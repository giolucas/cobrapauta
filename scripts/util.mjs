// Funções compartilhadas pela rotina e pelos módulos das casas.

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Minúsculas, sem acento, só letras/números separados por um espaço, com espaço nas pontas. */
export function normalizar(texto) {
  return ' ' + String(texto || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim() + ' ';
}

/**
 * Cada palavra-chave casa como palavra inteira no texto normalizado.
 * "furto+celular" exige as duas partes (em qualquer ordem).
 */
export function casaPalavraChave(textoNormalizado, chave) {
  return chave.split('+').every((parte) => {
    const p = normalizar(parte);
    return p.trim() && textoNormalizado.includes(p);
  });
}

/** Devolve os ids das pautas cujo texto casa com alguma palavra-chave. */
export function pautasDoTexto(texto, pautas) {
  const t = normalizar(texto);
  return pautas
    .filter((p) => p.ativa !== false && (p.palavrasChave || []).some((k) => casaPalavraChave(t, k)))
    .map((p) => p.id);
}

/** Limita a taxa de requisições (ex.: 8 por segundo para o Senado). */
export function limitador(porSegundo) {
  const intervalo = 1000 / porSegundo;
  let proximo = 0;
  return async () => {
    const agora = Date.now();
    const espera = Math.max(0, proximo - agora);
    proximo = Math.max(agora, proximo) + intervalo;
    if (espera) await sleep(espera);
  };
}

/** fetch com tempo-limite e até 3 tentativas para erros de rede/5xx/429. */
export async function buscar(url, { tipo = 'json', headers = {}, tentativas = 3, timeoutMs = 60000 } = {}) {
  let ultimoErro;
  for (let i = 1; i <= tentativas; i++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        headers: { Accept: tipo === 'json' ? 'application/json' : '*/*', 'User-Agent': 'CobraPauta/1.0 (rotina de avisos)', ...headers },
        signal: ctrl.signal,
      });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status}`);
        err.definitivo = true;
        throw err;
      }
      if (tipo === 'json') return await res.json();
      if (tipo === 'buffer') return Buffer.from(await res.arrayBuffer());
      return await res.text();
    } catch (e) {
      ultimoErro = e;
      if (e.definitivo || i === tentativas) break;
      await sleep(1500 * i);
    } finally {
      clearTimeout(t);
    }
  }
  throw new Error(`Falha ao buscar ${url.split('?')[0]}: ${ultimoErro?.message || ultimoErro}`);
}

/** Datas no formato AAAA-MM-DD entre desde e ate (inclusive). */
export function diasEntre(desde, ate) {
  const dias = [];
  const d = new Date(desde + 'T12:00:00Z');
  const fim = new Date(ate + 'T12:00:00Z');
  while (d <= fim) {
    dias.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return dias;
}

export const hojeISO = () => new Date().toISOString().slice(0, 10);

export function corta(texto, max) {
  const s = String(texto || '').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

/**
 * Formato comum que todo módulo de casa devolve:
 * {
 *   casa: 'camara'|'senado'|'alesp'|'cmsp',
 *   idExterno: string,
 *   sigla, numero, ano, ementa,
 *   url,                                   // página pública da proposição
 *   ultimaTramitacao: { data, descricao }, // data em ISO
 *   eventos: [{ data, descricao }],         // até 5 últimas tramitações, da mais antiga para a mais nova
 *   temas: number[],                       // só a Câmara preenche (codTema)
 *   autores: [{ idExterno, nome, cargo, partido, uf, nivel }]
 * }
 * Cada módulo exporta:
 *   coletar({ desde, ate, log }) -> candidatos (pode vir sem ultimaTramitacao/autores)
 *   detalhar(candidato)          -> candidato completo (chamado só para os que casaram com pautas)
 */
