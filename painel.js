// CobraPauta — painel da área logada (Fluent 2 + Firebase).
import {
  firebaseConfig, VAPID_KEY, carregarFirebase, carregarMessaging, carregarFluent, renovarTokenSePreciso,
  garantirPerfil, ROTULO_NIVEL, esc, lsGet, lsSet,
} from './nucleo.js?v=1';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const VISTAS = ['novidades', 'pautas', 'pessoas', 'avisos', 'configuracoes'];
const COR_NIVEL = { municipal: 'success', estadual: 'warning', federal: 'informative' };
const fmtData = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
const fmtDataHora = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const dataDe = (v) => (v?.toDate ? v.toDate() : v ? new Date(v) : null);
const formata = (v, f = fmtData) => { const d = dataDe(v); return d && !isNaN(d) ? f.format(d) : '—'; };

const st = {
  usuario: null,
  perfil: null,
  pautas: [],               // [{id, nome, curto}]
  minhas: new Set(),        // ids das pautas acompanhadas
  seguindo: new Map(),      // pessoaId -> dados da pessoa (quando conhecidos)
  pautaAtiva: null,
  nivelPessoas: 'todas',
  nivelNovidades: 'todas',
  pessoaFiltro: '',
  novidades: null,          // cache da última busca
  avisos: [],
};

let fb;            // { app, auth, db, A, F }
let pararAvisos = null;

// ---------- Utilidades de tela ----------
function mostrarEstado(nome) {
  $$('[data-estado]').forEach((s) => { s.hidden = s.dataset.estado !== nome; });
  if (nome) $$('[data-vista]').forEach((s) => { if (s.tagName === 'SECTION') s.hidden = true; });
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 3800);
}

function vazio(texto, acao = '') {
  return `<li class="vazio"><span>${texto}</span>${acao}</li>`;
}

// ---------- Menu e rotas ----------
function abrirMenu(abrir) {
  $('#menu').classList.toggle('is-aberto', abrir);
  $('#veu').hidden = !abrir;
  $('#abrirMenu').setAttribute('aria-expanded', String(abrir));
}
$('#abrirMenu').addEventListener('click', () => abrirMenu(!$('#menu').classList.contains('is-aberto')));
$('#veu').addEventListener('click', () => abrirMenu(false));
$('#menu').addEventListener('click', (e) => { if (e.target.closest('a')) abrirMenu(false); });

function vistaAtual() {
  const h = location.hash.replace('#', '');
  return VISTAS.includes(h) ? h : (st.minhas.size ? 'novidades' : 'pautas');
}

function irPara() {
  if (!st.usuario) return;
  const vista = vistaAtual();
  mostrarEstado(null);
  $$('section[data-vista]').forEach((s) => { s.hidden = s.dataset.vista !== vista; });
  $$('.menu__item').forEach((a) => {
    const ativo = a.dataset.vista === vista;
    a.classList.toggle('is-ativo', ativo);
    if (ativo) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  document.title = `${$(`.menu__item[data-vista="${vista}"] span`).textContent} · CobraPauta`;
  if (vista === 'novidades') carregarNovidades();
  if (vista === 'pessoas') renderAbasPautas();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', irPara);

// ---------- Início ----------
iniciar().catch((e) => {
  console.error(e);
  mostrarEstado('erro');
});

async function iniciar() {
  const [, firebase] = await Promise.all([carregarFluent(), carregarFirebase()]);
  fb = firebase;
  const { auth, A } = fb;

  $$('[data-sair]').forEach((b) => b.addEventListener('click', () => A.signOut(auth)));
  $('#reenviar').addEventListener('click', async () => {
    try { await A.sendEmailVerification(auth.currentUser, { url: location.href }); toast('Enviamos um novo link. Confira também o spam.'); }
    catch { toast('Não foi possível reenviar agora. Tente em alguns minutos.'); }
  });
  $('#jaConfirmei').addEventListener('click', async () => {
    await auth.currentUser.reload();
    await auth.currentUser.getIdToken(true);
    if (auth.currentUser.emailVerified) entrou(auth.currentUser);
    else toast('Ainda não encontramos a confirmação. Abra o link do e-mail e tente de novo.');
  });

  A.onAuthStateChanged(auth, (u) => {
    if (pararAvisos) { pararAvisos(); pararAvisos = null; }
    st.usuario = null;
    $('#topoUsuario').hidden = true;
    if (!u) return mostrarEstado('deslogado');
    const usaSenha = u.providerData.some((p) => p.providerId === 'password');
    if (usaSenha && !u.emailVerified) {
      $('#verificarEmail').textContent = u.email;
      return mostrarEstado('verificar');
    }
    entrou(u);
  });
}

async function entrou(u) {
  const { db, F } = fb;
  try {
    mostrarEstado('carregando');
    await renovarTokenSePreciso(u);
    st.perfil = await garantirPerfil(fb, u, []);
    st.usuario = u;
    $('#topoUsuario').hidden = false;
    $('#topoEmail').textContent = u.email;
    $('#topoAvatar').setAttribute('name', u.displayName || u.email);
    $('#contaEmail').textContent = `Conectado como ${u.email}`;

    const [pautasSnap, minhasSnap, seguindoSnap] = await Promise.all([
      F.getDocs(F.query(F.collection(db, 'pautas'), F.where('ativa', '==', true))).catch(() => null),
      F.getDocs(F.collection(db, 'usuarios', u.uid, 'pautas')),
      F.getDocs(F.collection(db, 'usuarios', u.uid, 'seguindo')),
    ]);
    st.pautas = pautasSnap?.size
      ? pautasSnap.docs.map((d) => ({ id: d.id, ...d.data() }))
      : await fetch('scripts/pautas.json').then((r) => r.json()).catch(() => []);
    st.pautas.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    st.minhas = new Set(minhasSnap.docs.map((d) => d.id));
    st.seguindo = new Map(seguindoSnap.docs.map((d) => [d.id, null]));

    configurarCanais();
    renderPautas();
    atualizarContadores();
    assinarAvisos();
    irPara();
  } catch (err) {
    console.error('Falha ao carregar o painel:', err?.code, err?.message);
    $('#erroMsg').textContent = `Não foi possível carregar o painel. Recarregue a página. (código: ${err?.code || 'desconhecido'})`;
    mostrarEstado('erro');
  }
}

function atualizarContadores() {
  $('#contPautas').textContent = st.minhas.size || '';
  $('#contSeguindo').textContent = st.seguindo.size || '';
}

// ---------- Minhas pautas ----------
function renderPautas() {
  $('#gradePautas').innerHTML = st.pautas.map((p) => {
    const on = st.minhas.has(p.id);
    return `<label class="pauta${on ? ' is-on' : ''}" data-pauta="${esc(p.id)}">
      <fluent-checkbox ${on ? 'checked' : ''} aria-label="${esc(p.nome)}"></fluent-checkbox>
      <span class="pauta__nome">${esc(p.nome)}</span>
    </label>`;
  }).join('');
}

$('#gradePautas').addEventListener('change', async (e) => {
  const card = e.target.closest('[data-pauta]');
  if (!card) return;
  const id = card.dataset.pauta;
  const on = e.target.checked;
  card.classList.toggle('is-on', on);
  const { db, F } = fb;
  const ref = F.doc(db, 'usuarios', st.usuario.uid, 'pautas', id);
  try {
    if (on) { await F.setDoc(ref, { pautaId: id, desde: F.serverTimestamp() }); st.minhas.add(id); }
    else { await F.deleteDoc(ref); st.minhas.delete(id); }
    atualizarContadores();
  } catch {
    e.target.checked = !on;
    card.classList.toggle('is-on', !on);
    toast('Não foi possível salvar. Tente de novo.');
  }
});

// ---------- Pessoas ----------
function renderAbasPautas() {
  const minhas = st.pautas.filter((p) => st.minhas.has(p.id));
  const abas = $('#abasPautas');
  if (!minhas.length) {
    abas.innerHTML = '';
    $('#listaPessoas').innerHTML = vazio('Escolha pelo menos uma pauta para ver quem defende cada uma.',
      '<fluent-anchor-button appearance="primary" href="#pautas">Escolher pautas</fluent-anchor-button>');
    return;
  }
  if (!minhas.some((p) => p.id === st.pautaAtiva)) st.pautaAtiva = minhas[0].id;
  abas.innerHTML = minhas.map((p) => `<fluent-tab id="pauta-${esc(p.id)}">${esc(p.curto || p.nome)}</fluent-tab>`).join('');
  requestAnimationFrame(() => { abas.activeid = `pauta-${st.pautaAtiva}`; });
  carregarPessoas();
}

$('#abasPautas').addEventListener('change', (e) => {
  const id = (e.target.activeid || '').replace(/^pauta-/, '');
  if (id && id !== st.pautaAtiva) { st.pautaAtiva = id; carregarPessoas(); }
});
$('#filtroNivelPessoas').addEventListener('change', (e) => {
  st.nivelPessoas = (e.target.activeid || 'pes-todas').replace('pes-', '');
  carregarPessoas();
});

let pessoasCache = new Map(); // pautaId -> lista
async function carregarPessoas() {
  const ul = $('#listaPessoas');
  const pautaId = st.pautaAtiva;
  if (!pautaId) return;
  if (!pessoasCache.has(pautaId)) {
    ul.innerHTML = '<li class="centro"><fluent-spinner size="small"></fluent-spinner></li>';
    const { db, F } = fb;
    try {
      const snap = await F.getDocs(F.query(F.collection(db, 'pessoas'), F.where('pautaIds', 'array-contains', pautaId), F.limit(150)));
      pessoasCache.set(pautaId, snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    } catch (err) {
      console.error(err);
      ul.innerHTML = vazio('Não foi possível carregar as pessoas agora. Tente de novo.');
      return;
    }
  }
  if (pautaId !== st.pautaAtiva) return;
  const todas = pessoasCache.get(pautaId);
  todas.forEach((p) => { if (st.seguindo.has(p.id)) st.seguindo.set(p.id, p); });
  const lista = todas
    .filter((p) => st.nivelPessoas === 'todas' || p.nivel === st.nivelPessoas)
    .sort((a, b) => (st.seguindo.has(b.id) - st.seguindo.has(a.id)) || a.nome.localeCompare(b.nome, 'pt-BR'));
  if (!lista.length) {
    ul.innerHTML = vazio(todas.length
      ? 'Ninguém nesta esfera para esta pauta ainda.'
      : 'Ainda não encontramos proposições sobre esta pauta. A rotina diária consulta as casas legislativas e as pessoas aparecem aqui assim que houver novidades.');
    return;
  }
  ul.innerHTML = lista.map((p) => {
    const segue = st.seguindo.has(p.id);
    return `<li class="cartao pessoa">
      <fluent-avatar name="${esc(p.nome)}" color="colorful" size="40"></fluent-avatar>
      <div>
        <div class="pessoa__nome">${esc(p.nome)}</div>
        <div class="pessoa__info">
          <fluent-badge appearance="tint" color="${COR_NIVEL[p.nivel] || 'informative'}" size="small">${ROTULO_NIVEL[p.nivel] || '—'}</fluent-badge>
          <span>${[p.cargo, p.partido, p.uf].filter(Boolean).map(esc).join(' · ')}</span>
        </div>
        ${p.atuacao ? `<div class="legenda">${esc(p.atuacao)}</div>` : ''}
      </div>
      <fluent-toggle-button data-seguir="${esc(p.id)}" ${segue ? 'pressed appearance="primary"' : ''} size="small">${segue ? 'Seguindo' : 'Seguir'}</fluent-toggle-button>
    </li>`;
  }).join('');
}

$('#listaPessoas').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-seguir]');
  if (!b) return;
  const id = b.dataset.seguir;
  const on = !st.seguindo.has(id);
  const pessoa = [...pessoasCache.values()].flat().find((p) => p.id === id) || null;
  const { db, F } = fb;
  const ref = F.doc(db, 'usuarios', st.usuario.uid, 'seguindo', id);
  try {
    if (on) { await F.setDoc(ref, { pessoaId: id, desde: F.serverTimestamp() }); st.seguindo.set(id, pessoa); }
    else { await F.deleteDoc(ref); st.seguindo.delete(id); }
    st.novidades = null;
    atualizarContadores();
    carregarPessoas();
    toast(on ? `Você está seguindo ${pessoa?.nome || 'esta pessoa'}.` : 'Você deixou de seguir.');
  } catch {
    toast('Não foi possível salvar. Tente de novo.');
  }
});

// ---------- Novidades ----------
$('#filtroNivelNovidades').addEventListener('change', (e) => {
  st.nivelNovidades = (e.target.activeid || 'nov-todas').replace('nov-', '');
  renderNovidades();
});
$('#filtroPessoa').addEventListener('change', (e) => { st.pessoaFiltro = e.target.value; renderNovidades(); });
$('#atualizarNovidades').addEventListener('click', () => { st.novidades = null; carregarNovidades(); });

async function completarSeguidos() {
  const faltam = [...st.seguindo.entries()].filter(([, v]) => !v).map(([id]) => id);
  if (!faltam.length) return;
  const { db, F } = fb;
  const docs = await Promise.all(faltam.map((id) => F.getDoc(F.doc(db, 'pessoas', id)).catch(() => null)));
  docs.forEach((d, i) => { st.seguindo.set(faltam[i], d?.exists() ? { id: d.id, ...d.data() } : { id: faltam[i], nome: faltam[i] }); });
}

async function carregarNovidades() {
  const ul = $('#listaNovidades');
  if (!st.seguindo.size) {
    st.novidades = [];
    $('#filtroPessoa').innerHTML = '<option value="">Todas as pessoas que sigo</option>';
    ul.innerHTML = vazio('Você ainda não segue ninguém. Escolha pessoas ligadas às suas pautas para ver o que cada uma apresentou e como os projetos andam.',
      `<fluent-anchor-button appearance="primary" href="${st.minhas.size ? '#pessoas' : '#pautas'}">${st.minhas.size ? 'Escolher pessoas' : 'Escolher pautas'}</fluent-anchor-button>`);
    return;
  }
  if (st.novidades) return renderNovidades();
  ul.innerHTML = '<li class="centro"><fluent-spinner size="small"></fluent-spinner><span>Buscando novidades…</span></li>';
  const { db, F } = fb;
  try {
    await completarSeguidos();
    const ids = [...st.seguindo.keys()];
    const lotes = [];
    for (let i = 0; i < ids.length; i += 30) lotes.push(ids.slice(i, i + 30));
    const resultados = await Promise.all(lotes.map(async (lote) => {
      const base = F.collection(db, 'proposicoes');
      try {
        return await F.getDocs(F.query(base, F.where('autorIds', 'array-contains-any', lote), F.orderBy('ultimaTramitacao.data', 'desc'), F.limit(60)));
      } catch (err) {
        // Sem o índice composto ainda: busca sem ordenar e ordena aqui. O erro traz o link para criar o índice.
        if (err?.code === 'failed-precondition') {
          console.warn('Crie o índice do Firestore para ordenar as novidades:', err.message);
          return F.getDocs(F.query(base, F.where('autorIds', 'array-contains-any', lote), F.limit(100)));
        }
        throw err;
      }
    }));
    const porId = new Map();
    resultados.forEach((snap) => snap.docs.forEach((d) => porId.set(d.id, { id: d.id, ...d.data() })));
    st.novidades = [...porId.values()].sort((a, b) => String(b.ultimaTramitacao?.data).localeCompare(String(a.ultimaTramitacao?.data)));
    const opcoes = [...st.seguindo.values()].filter(Boolean).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    $('#filtroPessoa').innerHTML = '<option value="">Todas as pessoas que sigo</option>'
      + opcoes.map((p) => `<option value="${esc(p.id)}"${p.id === st.pessoaFiltro ? ' selected' : ''}>${esc(p.nome)}</option>`).join('');
    renderNovidades();
  } catch (err) {
    console.error(err);
    ul.innerHTML = vazio(`Não foi possível carregar as novidades agora. (código: ${esc(err?.code || 'desconhecido')})`);
  }
}

function renderNovidades() {
  const ul = $('#listaNovidades');
  const lista = (st.novidades || [])
    .filter((p) => st.nivelNovidades === 'todas' || p.nivel === st.nivelNovidades)
    .filter((p) => !st.pessoaFiltro || (p.autorIds || []).includes(st.pessoaFiltro));

  $('#avisoEstadual').innerHTML = st.nivelNovidades === 'estadual' && !lista.length
    ? '<fluent-message-bar intent="warning" layout="multiline">Os dados da Assembleia Legislativa de SP podem estar indisponíveis: o portal de dados abertos da Alesp tem ficado fora do ar. As novidades estaduais aparecem assim que ele voltar.</fluent-message-bar>'
    : '';

  if (!lista.length) {
    ul.innerHTML = vazio(st.novidades?.length
      ? 'Nenhuma novidade com esses filtros.'
      : 'Ainda não há novidades das pessoas que você segue. A rotina diária consulta as casas legislativas todas as manhãs.');
    return;
  }
  const nomes = new Map([...st.seguindo.entries()].map(([id, p]) => [id, p?.nome || id]));
  ul.innerHTML = lista.map((p) => {
    const autores = (p.autorIds || []).filter((id) => st.seguindo.has(id)).map((id) => nomes.get(id));
    const eventos = (p.eventos || []).slice().reverse();
    const pautas = (p.pautaIds || []).map((id) => st.pautas.find((x) => x.id === id)?.curto).filter(Boolean);
    return `<li class="cartao novidade">
      <div class="novidade__topo">
        <fluent-badge appearance="tint" color="${COR_NIVEL[p.nivel] || 'informative'}" size="small">${ROTULO_NIVEL[p.nivel] || '—'}</fluent-badge>
        <span class="novidade__id">${esc(p.sigla)} ${esc(p.numero)}/${esc(p.ano)}</span>
        ${pautas.map((t) => `<fluent-badge appearance="outline" color="brand" size="small">${esc(t)}</fluent-badge>`).join('')}
      </div>
      <p class="novidade__ementa">${esc(p.ementa)}</p>
      ${autores.length ? `<div class="novidade__autores">De ${autores.map(esc).join(', ')}</div>` : ''}
      <div class="tramite">
        <span class="tramite__data">${formata(p.ultimaTramitacao?.data)}</span>
        <span class="tramite__texto">${esc(p.ultimaTramitacao?.descricao || 'Sem descrição')}</span>
      </div>
      ${eventos.length > 1 ? `<details class="historico"><summary>Histórico recente (${eventos.length})</summary><ol>
        ${eventos.map((e) => `<li><time>${formata(e.data)}</time>${esc(e.descricao)}</li>`).join('')}
      </ol></details>` : ''}
      <div class="fonte">
        <span>Fonte: ${esc(p.fonte || p.casa)}</span>
        <span>Publicado em ${formata(p.dataPublicacao || p.ultimaTramitacao?.data)}</span>
        <span>Coletado em ${formata(p.coletadoEm || p.atualizadoEm, fmtDataHora)}</span>
        ${p.url ? `<fluent-link href="${esc(p.url)}" target="_blank" rel="noopener">Conferir na fonte ↗</fluent-link>` : ''}
      </div>
    </li>`;
  }).join('');
}

// ---------- Avisos ----------
function assinarAvisos() {
  const { db, F } = fb;
  const q = F.query(F.collection(db, 'usuarios', st.usuario.uid, 'avisos'), F.orderBy('criadoEm', 'desc'), F.limit(60));
  pararAvisos = F.onSnapshot(q, (snap) => {
    st.avisos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderAvisos();
  }, (err) => console.error(err));
}

function renderAvisos() {
  const naoLidos = st.avisos.filter((a) => !a.lido).length;
  const cont = $('#contAvisos');
  cont.setAttribute('count', String(naoLidos));
  cont.hidden = !naoLidos;
  $('#lerTodos').hidden = !naoLidos;
  $('#avisosResumo').textContent = naoLidos
    ? `${naoLidos} não lido${naoLidos > 1 ? 's' : ''}. Os mesmos avisos chegam por e-mail e push, se estiverem ligados.`
    : 'Os avisos que também chegam por e-mail e push.';
  const ul = $('#listaAvisos');
  if (!st.avisos.length) {
    ul.innerHTML = vazio('Nenhum aviso ainda. Quando um projeto das suas pautas ou de quem você segue andar, ele aparece aqui.');
    return;
  }
  ul.innerHTML = st.avisos.map((a) => `
    <li class="cartao aviso${a.lido ? ' is-lido' : ''}">
      <span class="aviso__tipo">${a.tipo === 'nova-proposicao' ? 'Nova proposição' : 'Tramitação'} · ${formata(a.criadoEm, fmtDataHora)}</span>
      <h2 class="aviso__titulo">${esc(a.titulo)}</h2>
      <p class="corpo corpo--suave">${esc(a.texto)}</p>
      <div class="aviso__acoes">
        ${a.url ? `<fluent-link href="${esc(a.url)}" target="_blank" rel="noopener">Conferir na fonte ↗</fluent-link>` : ''}
        ${a.lido ? '' : `<fluent-button size="small" appearance="subtle" data-lido="${esc(a.id)}">Marcar como lido</fluent-button>`}
      </div>
    </li>`).join('');
}

$('#listaAvisos').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-lido]');
  if (!b) return;
  const { db, F } = fb;
  try { await F.updateDoc(F.doc(db, 'usuarios', st.usuario.uid, 'avisos', b.dataset.lido), { lido: true }); }
  catch { toast('Não foi possível marcar. Tente de novo.'); }
});
$('#lerTodos').addEventListener('click', async () => {
  const { db, F } = fb;
  const batch = F.writeBatch(db);
  st.avisos.filter((a) => !a.lido).forEach((a) => batch.update(F.doc(db, 'usuarios', st.usuario.uid, 'avisos', a.id), { lido: true }));
  try { await batch.commit(); } catch { toast('Não foi possível marcar. Tente de novo.'); }
});

// ---------- Configurações: e-mail e push ----------
function configurarCanais() {
  const email = $('#canalEmail');
  const push = $('#canalPush');
  email.checked = !!st.perfil.canaisAviso?.email;
  push.checked = !!st.perfil.canaisAviso?.push && lsGet('cp-fcm-token') !== null;
  dicaPush();
  if (configurarCanais.feito) return;
  configurarCanais.feito = true;

  email.addEventListener('change', async () => {
    const { db, F } = fb;
    try {
      await F.updateDoc(F.doc(db, 'usuarios', st.usuario.uid), { 'canaisAviso.email': email.checked });
      st.perfil.canaisAviso.email = email.checked;
      toast(email.checked ? 'Avisos por e-mail ligados.' : 'Avisos por e-mail desligados.');
    } catch {
      email.checked = !email.checked;
      toast('Não foi possível salvar. Tente de novo.');
    }
  });

  push.addEventListener('change', async () => {
    const ligar = push.checked;
    push.disabled = true;
    try {
      if (ligar) await ativarPush(); else await desativarPush();
    } catch (err) {
      push.checked = !ligar;
      toast(err.message || 'Não foi possível mudar as notificações.');
    } finally {
      push.disabled = false;
      dicaPush();
    }
  });
}

function dicaPush() {
  const el = $('#dicaPush');
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const instalado = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (!('Notification' in window) && ios && !instalado) {
    el.textContent = 'No iPhone, adicione o site à Tela de Início (Compartilhar → Adicionar à Tela de Início) e abra por lá para ativar.';
  } else if ('Notification' in window && Notification.permission === 'denied') {
    el.textContent = 'As notificações estão bloqueadas neste navegador. Libere nas configurações do site.';
  } else if (st.perfil?.canaisAviso?.push && lsGet('cp-fcm-token') === null) {
    el.textContent = 'Ligado em outro aparelho. Ative aqui para receber também neste.';
  } else {
    el.textContent = 'Notificação no celular ou computador a cada novidade.';
  }
}

async function messaging() {
  const M = await carregarMessaging();
  if (!(await M.isSupported())) throw new Error('Este navegador não aceita notificações push. No iPhone, adicione o site à Tela de Início.');
  const params = new URLSearchParams({ c: JSON.stringify(firebaseConfig) });
  const reg = await navigator.serviceWorker.register(`firebase-messaging-sw.js?${params}`, { scope: './' });
  return { M, msg: M.getMessaging(fb.app), reg };
}

async function ativarPush() {
  const permissao = await Notification.requestPermission();
  if (permissao !== 'granted') throw new Error('Você não permitiu as notificações.');
  const { M, msg, reg } = await messaging();
  const token = await M.getToken(msg, { vapidKey: VAPID_KEY, serviceWorkerRegistration: reg });
  const { db, F } = fb;
  await F.updateDoc(F.doc(db, 'usuarios', st.usuario.uid), { fcmTokens: F.arrayUnion(token), 'canaisAviso.push': true });
  lsSet('cp-fcm-token', token);
  st.perfil.canaisAviso.push = true;
  M.onMessage(msg, (p) => toast(p.notification?.title || 'Nova atualização nas suas pautas'));
  toast('Notificações ligadas neste aparelho.');
}

async function desativarPush() {
  const token = lsGet('cp-fcm-token');
  const { db, F } = fb;
  const dados = { 'canaisAviso.push': false };
  if (token) dados.fcmTokens = F.arrayRemove(token);
  await F.updateDoc(F.doc(db, 'usuarios', st.usuario.uid), dados);
  try { const { M, msg } = await messaging(); await M.deleteToken(msg); } catch { /* sem suporte */ }
  lsSet('cp-fcm-token', null);
  st.perfil.canaisAviso.push = false;
  toast('Notificações desligadas.');
}
