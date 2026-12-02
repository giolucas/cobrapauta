// Assembleia Legislativa de SP — arquivos XML de dados abertos (atualização diária).
// Arquivos usados (repositorioDados/processo_legislativo):
//   proposituras  → dados da propositura (IdDocumento, tipo, número, ano, ementa)
//   documento_andamento → tramitação (IdDocumento, data, descrição)
//   documento_autor     → autores (IdDocumento, autor)
// O servidor da Alesp é instável (503 e conexões recusadas são comuns). Se falhar,
// a rotina registra o erro e segue com as outras casas.
//
// ATENÇÃO: este módulo ainda não foi validado contra os arquivos reais, porque o
// servidor não respondeu durante o desenvolvimento. Os nomes das tags são lidos de
// forma tolerante (várias grafias). Rode o workflow com "modo: diagnostico" para ver
// a estrutura real e ajustar CAMPOS abaixo, se preciso.
import AdmZip from 'adm-zip';
import { XMLParser } from 'fast-xml-parser';
import { buscar } from '../util.mjs';

const BASE = process.env.ALESP_BASE || 'https://www.al.sp.gov.br/repositorioDados/processo_legislativo';
const ARQUIVOS = {
  proposituras: ['proposituras.zip', 'proposituras.xml', 'propositura.zip', 'propositura.xml'],
  andamentos: ['documento_andamento.zip', 'documento_andamento.xml'],
  autores: ['documento_autor.zip', 'documento_autor.xml'],
};
const TIPOS = new Set(['PL', 'PLC', 'PEC', 'PDL', 'PR']);

const CAMPOS = {
  id: ['IdDocumento', 'idDocumento', 'IdPropositura', 'id'],
  sigla: ['SiglaTipoDocumento', 'SgTipoDocumento', 'TipoDocumento', 'Sigla', 'sigla'],
  numero: ['NroLegislativo', 'NumeroLegislativo', 'Numero', 'NrDocumento', 'numero'],
  ano: ['AnoLegislativo', 'Ano', 'ano'],
  ementa: ['Ementa', 'ementa', 'DsEmenta'],
  dataAndamento: ['DtAndamento', 'DataAndamento', 'Data', 'DtEntrada', 'data'],
  descricaoAndamento: ['Descricao', 'DsAndamento', 'DescricaoAndamento', 'Andamento', 'descricao'],
  idAutor: ['IdAutor', 'IdDeputado', 'IdParlamentar', 'idAutor'],
  nomeAutor: ['NomeAutor', 'Autor', 'NomeParlamentar', 'Nome', 'nome'],
};
const campo = (obj, nomes) => {
  for (const n of nomes) if (obj?.[n] !== undefined && obj[n] !== '') return obj[n];
  return undefined;
};

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '', parseTagValue: false, trimValues: true });

async function baixarXml(nomes) {
  let ultimoErro;
  for (const nome of nomes) {
    try {
      const buf = await buscar(`${BASE}/${nome}`, { tipo: 'buffer', timeoutMs: 180000 });
      if (nome.endsWith('.zip')) {
        const entrada = new AdmZip(buf).getEntries().find((e) => e.entryName.toLowerCase().endsWith('.xml'));
        if (!entrada) throw new Error(`${nome} sem XML dentro`);
        return entrada.getData().toString('utf8');
      }
      return buf.toString('utf8');
    } catch (e) {
      ultimoErro = e;
    }
  }
  throw ultimoErro || new Error('nenhum arquivo encontrado');
}

/** Acha a maior lista de registros dentro do XML, seja qual for o nome da raiz. */
function registros(xmlTexto) {
  const raiz = parser.parse(xmlTexto);
  let melhor = [];
  const visitar = (no, prof) => {
    if (!no || typeof no !== 'object' || prof > 4) return;
    for (const v of Object.values(no)) {
      if (Array.isArray(v) && v.length > melhor.length) melhor = v;
      else if (v && typeof v === 'object') visitar(v, prof + 1);
    }
  };
  visitar(raiz, 0);
  return melhor;
}

let cache = null;

export async function coletar({ desde, ate, log }) {
  const [xmlAnd, xmlProp] = await Promise.all([baixarXml(ARQUIVOS.andamentos), baixarXml(ARQUIVOS.proposituras)]);
  const andamentos = registros(xmlAnd);
  const ultimoPorDoc = new Map();
  for (const a of andamentos) {
    const id = String(campo(a, CAMPOS.id) ?? '');
    const data = String(campo(a, CAMPOS.dataAndamento) ?? '').slice(0, 10);
    if (!id || !data || data < desde || data > ate) continue;
    const lista = ultimoPorDoc.get(id) || [];
    lista.push({ data: String(campo(a, CAMPOS.dataAndamento)), descricao: String(campo(a, CAMPOS.descricaoAndamento) ?? '') });
    ultimoPorDoc.set(id, lista);
  }
  const candidatos = [];
  for (const p of registros(xmlProp)) {
    const id = String(campo(p, CAMPOS.id) ?? '');
    const andamentosDoc = ultimoPorDoc.get(id);
    if (!andamentosDoc) continue;
    andamentosDoc.sort((a, b) => a.data.localeCompare(b.data));
    const iso = (d) => new Date(d.length <= 10 ? d + 'T12:00:00-03:00' : d).toISOString();
    const tram = andamentosDoc.at(-1);
    const sigla = String(campo(p, CAMPOS.sigla) ?? '').toUpperCase();
    if (sigla && !TIPOS.has(sigla)) continue;
    candidatos.push({
      casa: 'alesp',
      idExterno: id,
      sigla: sigla || 'PL',
      numero: Number(campo(p, CAMPOS.numero)) || null,
      ano: Number(campo(p, CAMPOS.ano)) || null,
      ementa: String(campo(p, CAMPOS.ementa) ?? ''),
      url: `https://www.al.sp.gov.br/propositura/?id=${encodeURIComponent(id)}`,
      ultimaTramitacao: { data: iso(tram.data), descricao: tram.descricao },
      eventos: andamentosDoc.slice(-5).map((a) => ({ data: iso(a.data), descricao: a.descricao })),
    });
  }
  cache = null;
  log(`alesp: ${andamentos.length} andamentos lidos, ${candidatos.length} proposituras com tramitação entre ${desde} e ${ate}`);
  return candidatos;
}

async function autoresPorDoc() {
  if (cache) return cache;
  cache = new Map();
  for (const a of registros(await baixarXml(ARQUIVOS.autores))) {
    const id = String(campo(a, CAMPOS.id) ?? '');
    const nome = campo(a, CAMPOS.nomeAutor);
    if (!id || !nome) continue;
    const lista = cache.get(id) || [];
    if (lista.length < 5) lista.push({ idExterno: String(campo(a, CAMPOS.idAutor) ?? nome), nome: String(nome) });
    cache.set(id, lista);
  }
  return cache;
}

export async function detalhar(c) {
  let autores = [];
  try {
    autores = ((await autoresPorDoc()).get(c.idExterno) || []).map((a) => ({
      ...a, cargo: 'Deputado(a) estadual', partido: '', uf: 'SP', nivel: 'estadual',
    }));
  } catch { /* sem autores: segue */ }
  return { ...c, temas: [], autores };
}

/** Usado pelo modo diagnóstico: mostra a estrutura dos arquivos, sem gravar nada. */
export async function diagnosticar(log) {
  for (const [chave, nomes] of Object.entries(ARQUIVOS)) {
    try {
      const xml = await baixarXml(nomes);
      const regs = registros(xml);
      log(`alesp/${chave}: ${(xml.length / 1e6).toFixed(1)} MB, ${regs.length} registros; campos do 1º: ${Object.keys(regs[0] || {}).join(', ')}`);
    } catch (e) {
      log(`alesp/${chave}: falhou (${e.message})`);
    }
  }
}
