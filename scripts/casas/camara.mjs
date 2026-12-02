// Câmara dos Deputados — https://dadosabertos.camara.leg.br/api/v2 (sem chave).
// /proposicoes com dataInicio/dataFim lista as proposições que TRAMITARAM no período.
import { buscar, limitador } from '../util.mjs';

const API = 'https://dadosabertos.camara.leg.br/api/v2';
const TIPOS = ['PL', 'PLP', 'PEC', 'PDL', 'MPV'];
const espera = limitador(8);
const cacheDeputados = new Map();

async function get(url) {
  await espera();
  return buscar(url);
}

export async function coletar({ desde, ate, log }) {
  const candidatos = [];
  for (const tipo of TIPOS) {
    let url = `${API}/proposicoes?dataInicio=${desde}&dataFim=${ate}&siglaTipo=${tipo}&itens=100&ordem=ASC&ordenarPor=id`;
    let paginas = 0;
    while (url && paginas < 200) {
      const r = await get(url);
      for (const p of r.dados || []) {
        candidatos.push({
          casa: 'camara',
          idExterno: String(p.id),
          sigla: p.siglaTipo,
          numero: p.numero,
          ano: p.ano,
          ementa: p.ementa || '',
          url: `https://www.camara.leg.br/proposicoesWeb/fichadetramitacao?idProposicao=${p.id}`,
        });
      }
      url = (r.links || []).find((l) => l.rel === 'next')?.href || null;
      paginas++;
    }
  }
  log(`camara: ${candidatos.length} proposições tramitaram entre ${desde} e ${ate}`);
  return candidatos;
}

async function deputado(uri) {
  if (cacheDeputados.has(uri)) return cacheDeputados.get(uri);
  let info = null;
  try {
    const d = (await get(uri)).dados;
    const s = d.ultimoStatus || {};
    info = {
      idExterno: String(d.id),
      nome: s.nomeEleitoral || s.nome || d.nomeCivil,
      cargo: d.sexo === 'F' ? 'Deputada federal' : 'Deputado federal',
      partido: s.siglaPartido || '',
      uf: s.siglaUf || '',
      nivel: 'federal',
    };
  } catch { /* autor sem cadastro acessível: ignora */ }
  cacheDeputados.set(uri, info);
  return info;
}

export async function detalhar(c) {
  const [det, autores, temas, tramitacoes] = await Promise.all([
    get(`${API}/proposicoes/${c.idExterno}`),
    get(`${API}/proposicoes/${c.idExterno}/autores`),
    get(`${API}/proposicoes/${c.idExterno}/temas`),
    get(`${API}/proposicoes/${c.idExterno}/tramitacoes`).catch(() => ({ dados: [] })),
  ]);
  const s = det.dados?.statusProposicao || {};
  const descricao = [s.descricaoTramitacao, s.siglaOrgao && `(${s.siglaOrgao})`, s.descricaoSituacao && `· ${s.descricaoSituacao}`]
    .filter(Boolean).join(' ');
  const deputados = (autores.dados || []).filter((a) => /\/deputados\/\d+$/.test(a.uri || '')).slice(0, 5);
  const pessoas = (await Promise.all(deputados.map((a) => deputado(a.uri)))).filter(Boolean);
  const eventos = (tramitacoes.dados || [])
    .filter((t) => t.dataHora)
    .sort((a, b) => String(a.dataHora).localeCompare(String(b.dataHora)) || (a.sequencia - b.sequencia))
    .slice(-5)
    .map((t) => ({
      data: new Date(t.dataHora + '-03:00').toISOString(),
      descricao: [t.descricaoTramitacao, t.siglaOrgao && `(${t.siglaOrgao})`].filter(Boolean).join(' '),
    }));
  return {
    ...c,
    eventos,
    ultimaTramitacao: { data: s.dataHora ? new Date(s.dataHora + '-03:00').toISOString() : null, descricao: descricao || s.despacho || '' },
    temas: (temas.dados || []).map((t) => Number(t.codTema)),
    autores: pessoas,
  };
}
