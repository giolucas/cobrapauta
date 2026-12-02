// Câmara Municipal de São Paulo — SPLEGIS (https://splegisws.saopaulo.sp.leg.br/ws/ws2.asmx), sem chave.
// MateriasEventosJSON?dataPesquisa=AAAA-MM-DD traz as matérias com evento de tramitação no dia,
// já com ementa, eventos e autores. VereadoresCMSPJSON traz o partido de cada vereador.
import { buscar, diasEntre } from '../util.mjs';

const WS = 'https://splegisws.saopaulo.sp.leg.br/ws/ws2.asmx';
const TIPOS = new Set(['PL', 'PLO', 'PDL', 'PR']);
let vereadores = null;

async function partidos() {
  if (vereadores) return vereadores;
  vereadores = new Map();
  try {
    const lista = await buscar(`${WS}/VereadoresCMSPJSON`, { timeoutMs: 120000 });
    for (const v of lista || []) {
      const filiacoes = [...(v.mandatos || []), ...(v.filiacoes || [])]
        .filter((m) => m?.partido?.sigla)
        .sort((a, b) => String(b.inicio).localeCompare(String(a.inicio)));
      vereadores.set(String(v.chave), { nome: v.nome, partido: filiacoes[0]?.partido?.sigla || '' });
    }
  } catch { /* sem partido, segue só com o nome */ }
  return vereadores;
}

const titulo = (nome) => String(nome || '').toLowerCase().replace(/(^|\s)\S/g, (l) => l.toUpperCase());

export async function coletar({ desde, ate, log }) {
  const porChave = new Map();
  for (const dia of diasEntre(desde, ate)) {
    const lista = await buscar(`${WS}/MateriasEventosJSON?dataPesquisa=${dia}`, { timeoutMs: 120000 });
    for (const m of lista || []) {
      if (!TIPOS.has(m.Sigla) || !m.Ementa) continue;
      const id = `${m.Sigla}-${m.Numero}-${m.Ano}`;
      const eventos = [...(porChave.get(id)?.eventos || []), ...(m.Eventos || [])];
      porChave.set(id, { ...m, eventos });
    }
  }
  const candidatos = [...porChave.entries()].map(([id, m]) => {
    const ordenados = m.eventos.sort((a, b) => String(a.Data).localeCompare(String(b.Data)));
    const ultimo = ordenados.at(-1);
    const limpa = (d) => String(d || '').replace(/^Matéria [^:]+:\s*/, '');
    return {
      casa: 'cmsp',
      idExterno: id,
      sigla: m.Sigla,
      numero: m.Numero,
      ano: m.Ano,
      ementa: m.Ementa,
      url: 'https://splegisconsulta.saopaulo.sp.leg.br/', // consulta pública (busca por tipo, número e ano)
      ultimaTramitacao: ultimo
        ? { data: new Date(ultimo.Data + '-03:00').toISOString(), descricao: limpa(ultimo.Descricao) }
        : null,
      eventos: ordenados.slice(-5).map((e) => ({ data: new Date(e.Data + '-03:00').toISOString(), descricao: limpa(e.Descricao) })),
      _autores: (m.Autores || []).slice(0, 5),
    };
  });
  log(`cmsp: ${candidatos.length} matérias com tramitação entre ${desde} e ${ate}`);
  return candidatos;
}

export async function detalhar(c) {
  const mapa = await partidos();
  const autores = (c._autores || []).map((a) => ({
    idExterno: String(a.Chave),
    nome: titulo(a.Nome),
    cargo: 'Vereador(a)',
    partido: mapa.get(String(a.Chave))?.partido || '',
    uf: 'São Paulo (SP)',
    nivel: 'municipal',
  }));
  const { _autores, ...resto } = c;
  return { ...resto, temas: [], autores };
}
