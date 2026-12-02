// Rotina diária do CobraPauta (GitHub Actions, Node 20).
//
// 1. Busca novidades em cada casa (Câmara, Senado, Alesp, CMSP). Uma casa que falha não derruba as outras.
// 2. Vincula proposições às pautas (palavrasChave; codTemaCamara restringe as da Câmara a esse tema).
//    Só grava em `proposicoes` quando ultimaTramitacao mudou.
// 3. Para cada mudança, acha quem acompanha (collectionGroup 'pautas' e 'seguindo') e cria avisos.
// 4. Envia push (FCM) e um e-mail de resumo por dia por usuário (Brevo), até 300 e-mails/dia.
//
// Variáveis de ambiente:
//   FIREBASE_SERVICE_ACCOUNT  (secret) JSON da conta de serviço
//   BREVO_API_KEY             (secret) chave da API do Brevo
//   EMAIL_REMETENTE           (variable) e-mail verificado no Brevo
//   SITE_URL                  (opcional) padrão https://giolucas.github.io/cobrapauta/
//   MODO                      'normal' | 'diagnostico' (só busca e mostra, não grava nada)
//   DRY_RUN=1                 igual ao diagnóstico, usando scripts/pautas.json (para rodar sem Firebase)
//   CASAS                     lista separada por vírgula (padrão: camara,senado,alesp,cmsp)
// Nenhum segredo é impresso no log.

import { readFile } from 'node:fs/promises';
import { pautasDoTexto, hojeISO, corta } from './util.mjs';

const MODO = process.env.DRY_RUN === '1' ? 'diagnostico' : (process.env.MODO || 'normal');
const SITE_URL = process.env.SITE_URL || 'https://giolucas.github.io/cobrapauta/';
const LIMITE_EMAILS_DIA = Number(process.env.LIMITE_EMAILS_DIA || 300);
const MAX_AVISOS_POR_USUARIO = 30;
const CASAS = (process.env.CASAS || 'camara,senado,alesp,cmsp').split(',').map((s) => s.trim()).filter(Boolean);

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const contagem = { leituras: 0, escritas: 0, avisos: 0, push: 0, emails: 0 };

// ---------- Firebase ----------
let admin, db, FieldValue, Timestamp;
async function iniciarFirebase() {
  const bruto = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!bruto) throw new Error('FIREBASE_SERVICE_ACCOUNT não definido.');
  let conta;
  try { conta = JSON.parse(bruto); } catch { throw new Error('FIREBASE_SERVICE_ACCOUNT não é um JSON válido.'); }
  admin = (await import('firebase-admin')).default;
  admin.initializeApp({ credential: admin.credential.cert(conta) });
  db = admin.firestore();
  ({ FieldValue, Timestamp } = await import('firebase-admin/firestore'));
}

// ---------- Passo 1: coleta ----------
async function coletarCasas(desde, ate) {
  const resultado = [];
  for (const nome of CASAS) {
    try {
      const mod = await import(`./casas/${nome}.mjs`);
      if (MODO === 'diagnostico' && nome === 'alesp' && mod.diagnosticar) await mod.diagnosticar(log);
      const itens = await mod.coletar({ desde, ate, log });
      resultado.push({ nome, mod, itens });
    } catch (e) {
      log(`ERRO em ${nome}: ${e.message}. Seguindo com as outras casas.`);
    }
  }
  return resultado;
}

// ---------- Passo 2: vínculo com pautas ----------
async function vincular(casas, pautas) {
  const vinculadas = [];
  for (const { nome, mod, itens } of casas) {
    let n = 0;
    for (const item of itens) {
      const ids = pautasDoTexto(item.ementa, pautas);
      if (!ids.length) continue;
      try {
        const completo = await mod.detalhar(item);
        const pautaIds = ids.filter((id) => {
          const tema = pautas.find((p) => p.id === id)?.codTemaCamara;
          return !(nome === 'camara' && tema && !(completo.temas || []).includes(Number(tema)));
        });
        if (!pautaIds.length || !completo.ultimaTramitacao?.data) continue;
        vinculadas.push({ ...completo, pautaIds });
        n++;
      } catch (e) {
        log(`aviso: não deu para detalhar ${nome} ${item.idExterno}: ${e.message}`);
      }
    }
    log(`${nome}: ${n} proposições ligadas a pautas`);
  }
  return vinculadas;
}

const FONTES = {
  camara: { nome: 'Câmara dos Deputados · Dados Abertos', nivel: 'federal' },
  senado: { nome: 'Senado Federal · Dados Abertos', nivel: 'federal' },
  alesp: { nome: 'Assembleia Legislativa de SP · Dados Abertos', nivel: 'estadual' },
  cmsp: { nome: 'Câmara Municipal de São Paulo · SPLEGIS', nivel: 'municipal' },
};

/** Junta o histórico guardado com o novo, sem repetir, e fica com os 5 mais recentes. */
function juntarEventos(antigos = [], novos = [], ultima) {
  const todos = [...antigos, ...novos, ...(ultima ? [ultima] : [])].filter((e) => e?.data);
  const unicos = new Map(todos.map((e) => [`${e.data}|${e.descricao}`, { data: e.data, descricao: corta(e.descricao, 300) }]));
  return [...unicos.values()].sort((a, b) => a.data.localeCompare(b.data)).slice(-5);
}

const idProposicao = (p) => `${p.casa}-${p.idExterno}`.replace(/\//g, '_');
const idPessoa = (casa, idExterno) => `${casa}-${idExterno}`.replace(/\//g, '_');

async function gravarMudancas(vinculadas, primeiraExecucao) {
  const mudancas = [];
  for (let i = 0; i < vinculadas.length; i += 300) {
    const lote = vinculadas.slice(i, i + 300);
    const refs = lote.map((p) => db.collection('proposicoes').doc(idProposicao(p)));
    const snaps = await db.getAll(...refs);
    contagem.leituras += snaps.length;
    const batch = db.batch();
    let escritasLote = 0;
    lote.forEach((p, j) => {
      const antes = snaps[j].exists ? snaps[j].data() : null;
      const mesma = antes && antes.ultimaTramitacao?.data === p.ultimaTramitacao.data
        && antes.ultimaTramitacao?.descricao === p.ultimaTramitacao.descricao;
      if (mesma) return;
      const autorIds = (p.autores || []).map((a) => idPessoa(p.casa, a.idExterno));
      const pautaIds = [...new Set([...(antes?.pautaIds || []), ...p.pautaIds])];
      batch.set(refs[j], {
        casa: p.casa,
        nivel: FONTES[p.casa]?.nivel || null,
        fonte: FONTES[p.casa]?.nome || p.casa,
        idExterno: p.idExterno,
        sigla: p.sigla,
        numero: p.numero,
        ano: p.ano,
        ementa: p.ementa,
        url: p.url || null,
        pautaIds,
        autorIds,
        ultimaTramitacao: { data: p.ultimaTramitacao.data, descricao: corta(p.ultimaTramitacao.descricao, 500) },
        eventos: juntarEventos(antes?.eventos, p.eventos, p.ultimaTramitacao),
        dataPublicacao: p.ultimaTramitacao.data, // quando aconteceu na casa legislativa
        coletadoEm: FieldValue.serverTimestamp(), // quando a rotina buscou
        atualizadoEm: FieldValue.serverTimestamp(),
      });
      escritasLote++;
      for (const a of p.autores || []) {
        batch.set(db.collection('pessoas').doc(idPessoa(p.casa, a.idExterno)), {
          nome: a.nome, cargo: a.cargo, partido: a.partido || '', uf: a.uf || '', nivel: a.nivel,
          casa: p.casa, idExterno: a.idExterno,
          pautaIds: FieldValue.arrayUnion(...pautaIds),
          atuacao: `Autor(a) de ${p.sigla} ${p.numero}/${p.ano}`,
          atualizadoEm: FieldValue.serverTimestamp(),
        }, { merge: true });
        escritasLote++;
      }
      mudancas.push({ ...p, id: idProposicao(p), pautaIds, autorIds, nova: !antes });
    });
    if (escritasLote) {
      await batch.commit();
      contagem.escritas += escritasLote;
    }
  }
  log(`${mudancas.length} proposições mudaram (${mudancas.filter((m) => m.nova).length} novas no banco)`);
  if (primeiraExecucao) log('Primeira execução: o banco foi preenchido sem gerar avisos.');
  return primeiraExecucao ? [] : mudancas;
}

// ---------- Passo 3: avisos ----------
async function seguidores(colecao, campo, valor, cache) {
  if (cache.has(valor)) return cache.get(valor);
  const snap = await db.collectionGroup(colecao).where(campo, '==', valor).get();
  contagem.leituras += Math.max(1, snap.size);
  const uids = snap.docs.map((d) => d.ref.parent.parent?.id).filter(Boolean);
  cache.set(valor, uids);
  return uids;
}

async function criarAvisos(mudancas, pautas) {
  const cachePautas = new Map();
  const cachePessoas = new Map();
  const porUsuario = new Map(); // uid -> avisos[]
  for (const m of mudancas) {
    const destinos = new Map(); // uid -> pautaId (ou null se veio por "seguindo")
    for (const pid of m.pautaIds) for (const uid of await seguidores('pautas', 'pautaId', pid, cachePautas)) if (!destinos.has(uid)) destinos.set(uid, pid);
    for (const aid of m.autorIds) for (const uid of await seguidores('seguindo', 'pessoaId', aid, cachePessoas)) if (!destinos.has(uid)) destinos.set(uid, null);
    for (const [uid, pautaId] of destinos) {
      const pauta = pautas.find((p) => p.id === (pautaId || m.pautaIds[0]));
      const ident = `${m.sigla} ${m.numero}/${m.ano}`;
      const aviso = {
        tipo: m.nova ? 'nova-proposicao' : 'tramitacao',
        titulo: m.nova ? `Nova proposição em ${pauta?.nome || 'sua pauta'}: ${ident}` : `${ident} andou · ${pauta?.nome || 'pessoa que você segue'}`,
        texto: corta(`${m.ultimaTramitacao.descricao} — ${m.ementa}`, 400),
        pautaId: pauta?.id || null,
        proposicaoId: m.id,
        url: m.url || null,
        lido: false,
        criadoEm: FieldValue.serverTimestamp(),
      };
      const lista = porUsuario.get(uid) || [];
      if (lista.length < MAX_AVISOS_POR_USUARIO) lista.push(aviso);
      porUsuario.set(uid, lista);
    }
  }
  let batch = db.batch();
  let n = 0;
  for (const [uid, avisos] of porUsuario) {
    const ref = db.collection('usuarios').doc(uid);
    for (const a of avisos) { batch.set(ref.collection('avisos').doc(), a); n++; }
    batch.set(ref, { resumoPendente: true }, { merge: true });
    n++;
    if (n >= 400) { await batch.commit(); contagem.escritas += n; batch = db.batch(); n = 0; }
  }
  if (n) { await batch.commit(); contagem.escritas += n; }
  contagem.avisos = [...porUsuario.values()].reduce((s, l) => s + l.length, 0);
  log(`${contagem.avisos} avisos criados para ${porUsuario.size} pessoas`);
  return porUsuario;
}

// ---------- Passo 4a: push ----------
const TOKEN_INVALIDO = new Set(['messaging/registration-token-not-registered', 'messaging/invalid-registration-token', 'messaging/invalid-argument']);

async function enviarPush(porUsuario) {
  for (const [uid, avisos] of porUsuario) {
    const ref = db.collection('usuarios').doc(uid);
    const snap = await ref.get();
    contagem.leituras++;
    const u = snap.data() || {};
    const tokens = (u.fcmTokens || []).slice(0, 10);
    if (!u.canaisAviso?.push || !tokens.length) continue;
    const titulo = avisos.length === 1 ? avisos[0].titulo : `${avisos.length} novidades nas suas pautas`;
    const corpo = avisos.length === 1 ? corta(avisos[0].texto, 160) : corta(avisos.map((a) => a.titulo).join(' · '), 160);
    try {
      const r = await admin.messaging().sendEachForMulticast({
        tokens,
        notification: { title: titulo, body: corpo },
        webpush: {
          notification: { icon: `${SITE_URL}icon-192.png`, badge: `${SITE_URL}icon-192.png` },
          fcmOptions: { link: `${SITE_URL}#conta` },
        },
      });
      contagem.push += r.successCount;
      const ruins = r.responses.map((x, i) => (!x.success && TOKEN_INVALIDO.has(x.error?.code) ? tokens[i] : null)).filter(Boolean);
      if (ruins.length) {
        await ref.update({ fcmTokens: FieldValue.arrayRemove(...ruins) });
        contagem.escritas++;
      }
    } catch (e) {
      log(`push falhou para um usuário: ${e.code || e.message}`);
    }
  }
}

// ---------- Passo 4b: e-mail de resumo (Brevo) ----------
const escHtml = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function montarEmail(avisos) {
  const itens = avisos.map((a) => `
    <tr><td style="padding:14px 0;border-bottom:1px solid #E6E2F6">
      <div style="font:700 16px/1.35 Arial,sans-serif;color:#2A1B5C">${escHtml(a.titulo)}</div>
      <div style="font:14px/1.5 Arial,sans-serif;color:#5E5A78;margin-top:4px">${escHtml(a.texto)}</div>
      ${a.url ? `<a href="${escHtml(a.url)}" style="font:700 14px Arial,sans-serif;color:#6D3FE8">Ver na fonte oficial</a>` : ''}
    </td></tr>`).join('');
  const html = `<!doctype html><html><body style="margin:0;background:#F7F5FE">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
  <table role="presentation" width="100%" style="max-width:560px;background:#fff;border-radius:16px;padding:28px" cellpadding="0" cellspacing="0">
    <tr><td style="font:700 22px Arial,sans-serif;color:#2A1B5C">Cobra<span style="color:#6D3FE8">Pauta</span></td></tr>
    <tr><td style="font:15px/1.5 Arial,sans-serif;color:#5E5A78;padding:8px 0 6px">Novidades nas pautas e pessoas que você acompanha:</td></tr>
    ${itens}
    <tr><td style="padding-top:22px"><a href="${SITE_URL}#conta" style="display:inline-block;background:#6D3FE8;color:#fff;font:700 15px Arial,sans-serif;padding:12px 22px;border-radius:999px;text-decoration:none">Ver todos os avisos</a></td></tr>
    <tr><td style="font:12px/1.5 Arial,sans-serif;color:#77738F;padding-top:22px">Você recebe este resumo porque ativou os avisos por e-mail no CobraPauta. Para parar, desligue "Avisos por e-mail" em ${SITE_URL}#conta.</td></tr>
  </table></td></tr></table></body></html>`;
  const texto = avisos.map((a) => `• ${a.titulo}\n  ${a.texto}${a.url ? `\n  ${a.url}` : ''}`).join('\n\n')
    + `\n\nVer todos os avisos: ${SITE_URL}#conta\nPara parar, desligue "Avisos por e-mail" na sua conta.`;
  return { html, texto };
}

async function enviarEmails(estado) {
  const chave = process.env.BREVO_API_KEY;
  const remetente = process.env.EMAIL_REMETENTE;
  if (!chave || !remetente) { log('E-mail desativado: falta BREVO_API_KEY ou EMAIL_REMETENTE.'); return; }
  const hoje = hojeISO();
  const jaEnviados = estado.emailsDia === hoje ? (estado.emailsHoje || 0) : 0;
  let restante = Math.max(0, LIMITE_EMAILS_DIA - jaEnviados);
  if (!restante) { log('Limite diário de e-mails já atingido; o resto fica para amanhã.'); return { emailsDia: hoje, emailsHoje: jaEnviados }; }

  const pendentes = await db.collection('usuarios').where('resumoPendente', '==', true).limit(restante + 50).get();
  contagem.leituras += Math.max(1, pendentes.size);
  let enviados = 0;
  for (const doc of pendentes.docs) {
    const u = doc.data();
    if (!u.canaisAviso?.email || !u.email) {
      await doc.ref.update({ resumoPendente: false });
      contagem.escritas++;
      continue;
    }
    if (enviados >= restante) break; // fica pendente para amanhã
    let q = doc.ref.collection('avisos').orderBy('criadoEm', 'desc').limit(20);
    if (u.ultimoResumoEm) q = doc.ref.collection('avisos').where('criadoEm', '>', u.ultimoResumoEm).orderBy('criadoEm', 'desc').limit(20);
    const avisosSnap = await q.get();
    contagem.leituras += Math.max(1, avisosSnap.size);
    const avisos = avisosSnap.docs.map((d) => d.data());
    if (!avisos.length) {
      await doc.ref.update({ resumoPendente: false });
      contagem.escritas++;
      continue;
    }
    const { html, texto } = montarEmail(avisos);
    try {
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': chave, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          sender: { name: 'CobraPauta', email: remetente },
          to: [{ email: u.email }],
          subject: avisos.length === 1 ? `CobraPauta: ${corta(avisos[0].titulo, 90)}` : `CobraPauta: ${avisos.length} novidades nas suas pautas`,
          htmlContent: html,
          textContent: texto,
        }),
      });
      if (!res.ok) throw new Error(`Brevo HTTP ${res.status}`);
      enviados++;
      await doc.ref.update({ resumoPendente: false, ultimoResumoEm: Timestamp.now() });
      contagem.escritas++;
    } catch (e) {
      log(`e-mail não enviado (${e.message}); tenta de novo amanhã.`);
      if (/HTTP (401|403)/.test(e.message)) break; // chave inválida: não adianta insistir
    }
  }
  contagem.emails = enviados;
  log(`${enviados} e-mails de resumo enviados (${jaEnviados + enviados}/${LIMITE_EMAILS_DIA} hoje)`);
  return { emailsDia: hoje, emailsHoje: jaEnviados + enviados };
}

// ---------- Execução ----------
function janela(ultimaExecucao, diasPrimeiraVez = 2) {
  const ate = hojeISO();
  const d = ultimaExecucao ? new Date(ultimaExecucao) : new Date(Date.now() - diasPrimeiraVez * 86400000);
  d.setUTCDate(d.getUTCDate() - 1); // 1 dia de folga para tramitações registradas com atraso
  const limite = new Date(Date.now() - 30 * 86400000);
  const desde = (d < limite ? limite : d).toISOString().slice(0, 10);
  return { desde, ate };
}

async function principal() {
  log(`CobraPauta · rotina de avisos · modo ${MODO} · casas: ${CASAS.join(', ')}`);

  if (MODO === 'diagnostico') {
    const pautas = JSON.parse(await readFile(new URL('./pautas.json', import.meta.url), 'utf8'));
    const { desde, ate } = janela(null);
    const casas = await coletarCasas(desde, ate);
    const vinculadas = await vincular(casas, pautas);
    for (const p of vinculadas.slice(0, 40)) {
      log(`  [${p.casa}] ${p.sigla} ${p.numero}/${p.ano} → ${p.pautaIds.join(', ')} · ${corta(p.ultimaTramitacao.descricao, 80)} · autores: ${(p.autores || []).map((a) => `${a.nome} (${a.partido || '?'})`).join('; ') || '—'}`);
    }
    log(`Diagnóstico concluído: ${vinculadas.length} proposições ligadas a pautas. Nada foi gravado.`);
    return;
  }

  await iniciarFirebase();
  const estadoRef = db.collection('sistema').doc('rotina');
  const estadoSnap = await estadoRef.get();
  contagem.leituras++;
  const estado = estadoSnap.exists ? estadoSnap.data() : {};
  const primeiraExecucao = !estadoSnap.exists;

  const pautasSnap = await db.collection('pautas').where('ativa', '==', true).get();
  contagem.leituras += Math.max(1, pautasSnap.size);
  const pautas = pautasSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  if (!pautas.length) throw new Error('Nenhuma pauta ativa no Firestore. Rode o workflow com "semear_pautas" marcado.');

  // Primeira execução: busca os últimos 30 dias para já haver pessoas e novidades no painel.
  const { desde, ate } = janela(estado.ultimaExecucao?.toDate?.(), 30);
  log(`Janela: ${desde} a ${ate}`);

  const casas = await coletarCasas(desde, ate);
  const vinculadas = await vincular(casas, pautas);
  const mudancas = await gravarMudancas(vinculadas, primeiraExecucao);
  const porUsuario = mudancas.length ? await criarAvisos(mudancas, pautas) : new Map();
  if (porUsuario.size) await enviarPush(porUsuario);
  const estadoEmail = await enviarEmails(estado);

  await estadoRef.set({
    ultimaExecucao: FieldValue.serverTimestamp(),
    ...(estadoEmail || {}),
    ultimoResumo: { ...contagem, casasOk: casas.map((c) => c.nome) },
  }, { merge: true });
  contagem.escritas++;
  log(`Fim. Leituras ~${contagem.leituras}, escritas ~${contagem.escritas} (cota grátis: 50 mil leituras e 20 mil escritas por dia).`);
}

principal().catch((e) => {
  console.error(`Falha na rotina: ${e.message}`);
  process.exit(1);
});
