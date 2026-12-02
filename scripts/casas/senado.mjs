// Senado Federal — https://legis.senado.leg.br/dadosabertos (endpoints /processo, sem chave).
// /processo?numdias=N lista os processos atualizados nos últimos N dias (máx. 30).
// Limite: ~10 req/s; usamos 8.
import { buscar, limitador } from '../util.mjs';

const API = 'https://legis.senado.leg.br/dadosabertos';
const TIPOS = new Set(['PL', 'PLP', 'PEC', 'PDL', 'MPV', 'PLN']);
const espera = limitador(8);

async function get(url) {
  await espera();
  return buscar(url);
}

function diasDesde(desde) {
  const ms = Date.now() - new Date(desde + 'T00:00:00-03:00').getTime();
  return Math.min(30, Math.max(1, Math.ceil(ms / 86400000)));
}

export async function coletar({ desde, ate, log }) {
  const lista = await get(`${API}/processo?numdias=${diasDesde(desde)}`);
  const candidatos = [];
  for (const p of Array.isArray(lista) ? lista : []) {
    const m = /^(\S+)\s+(\d+)\/(\d{4})/.exec(p.identificacao || '');
    if (!m || !TIPOS.has(m[1])) continue;
    candidatos.push({
      casa: 'senado',
      idExterno: String(p.id),
      sigla: m[1],
      numero: Number(m[2]),
      ano: Number(m[3]),
      ementa: p.ementa || '',
      url: p.codigoMateria
        ? `https://www25.senado.leg.br/web/atividade/materias/-/materia/${p.codigoMateria}`
        : 'https://www25.senado.leg.br/web/atividade/materias',
    });
  }
  log(`senado: ${candidatos.length} processos atualizados desde ${desde}`);
  return candidatos;
}

export async function detalhar(c) {
  const d = await get(`${API}/processo/${c.idExterno}`);
  const informes = (d.autuacoes || []).flatMap((a) => a.informesLegislativos || []);
  informes.sort((a, b) => String(a.data).localeCompare(String(b.data)));
  const ultimo = informes[informes.length - 1];
  const colegiado = ultimo?.colegiado?.sigla ? ` (${ultimo.colegiado.sigla})` : '';
  const autores = (d.autoriaIniciativa || [])
    .filter((a) => a.codigoParlamentar && /SENADOR/i.test(a.siglaTipo || ''))
    .slice(0, 5)
    .map((a) => ({
      idExterno: String(a.codigoParlamentar),
      nome: a.autor,
      cargo: a.sexo === 'F' ? 'Senadora' : 'Senador',
      partido: a.siglaPartido || '',
      uf: a.uf || '',
      nivel: 'federal',
    }));
  const eventos = informes.slice(-5).map((i) => ({
    data: new Date(String(i.data).replace(' ', 'T') + '-03:00').toISOString(),
    descricao: (i.descricao || '') + (i.colegiado?.sigla ? ` (${i.colegiado.sigla})` : ''),
  }));
  return {
    ...c,
    eventos,
    ultimaTramitacao: ultimo
      ? { data: new Date(String(ultimo.data).replace(' ', 'T') + '-03:00').toISOString(), descricao: (ultimo.descricao || '') + colegiado }
      : { data: d.dataSituacaoAtual ? new Date(d.dataSituacaoAtual + 'T12:00:00-03:00').toISOString() : null, descricao: d.situacaoAtual || '' },
    temas: [],
    autores,
  };
}
