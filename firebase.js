// CobraPauta — área logada (Firebase Auth, Firestore e Cloud Messaging).
// Carregado como módulo depois do app.js; conversa com ele por window.CobraPauta.
// Sem configuração (apiKey vazia), o site segue funcionando com os exemplos e a conta mostra "em breve".

// Configuração do web app (é pública por natureza; a proteção fica nas regras do Firestore).
export const firebaseConfig = {
  apiKey: 'AIzaSyCMEZyJNEAnhIsGXHSckLGFWLDOJAhVKO8',
  authDomain: 'cobrapauta.firebaseapp.com',
  projectId: 'cobrapauta',
  storageBucket: 'cobrapauta.firebasestorage.app',
  messagingSenderId: '102750458202',
  appId: '1:102750458202:web:ccd2b09174560218b96363',
};
// Chave pública VAPID (Configurações do projeto → Cloud Messaging → Certificados push da Web).
const VAPID_KEY = 'BEpk8ef-Aa6yx5cAgmpwpeI3uRG94poaE6DmXYNCy5renUkL0ApXkY7ZODdtg7CIfPdE-23Zov4kImL_xt2YWpU';

const V = '10.14.1';
const CDN = `https://www.gstatic.com/firebasejs/${V}`;
const CP = window.CobraPauta;
const $ = (s) => document.querySelector(s);
const URL_VOLTA = location.origin + location.pathname + '#conta';

const ui = {
  box: $('#contaBox'),
  navLogin: $('#navLogin'),
  msg: $('#contaMsg'),
  avisosBox: $('#avisosBox'),
};

function estado(nome) {
  ui.box.dataset.estado = nome;
  ui.box.querySelectorAll('[data-quando]').forEach((el) => {
    el.hidden = !el.dataset.quando.split(' ').includes(nome);
  });
  ui.avisosBox.hidden = nome !== 'logado';
}

function mensagem(texto, tipo = 'info') {
  ui.msg.textContent = texto || '';
  ui.msg.dataset.tipo = tipo;
}

const ERROS = {
  'auth/invalid-email': 'Esse e-mail não parece válido.',
  'auth/missing-password': 'Digite sua senha.',
  'auth/weak-password': 'Use uma senha com pelo menos 8 caracteres.',
  'auth/email-already-in-use': 'Já existe uma conta com esse e-mail. Use "Entrar" ou "Esqueci minha senha".',
  'auth/invalid-credential': 'E-mail ou senha incorretos.',
  'auth/wrong-password': 'E-mail ou senha incorretos.',
  'auth/user-not-found': 'E-mail ou senha incorretos.',
  'auth/too-many-requests': 'Muitas tentativas. Espere alguns minutos e tente de novo.',
  'auth/popup-closed-by-user': 'A janela do Google foi fechada antes de terminar.',
  'auth/network-request-failed': 'Sem conexão. Verifique sua internet e tente de novo.',
  'auth/unauthorized-domain': 'Este endereço ainda não está autorizado no Firebase.',
  'auth/account-exists-with-different-credential': 'Esse e-mail já entrou de outro jeito. Use o mesmo método da primeira vez.',
};
const traduz = (e) => ERROS[e?.code] || 'Algo deu errado. Tente de novo em instantes.';

if (!CP) {
  // app.js antigo em cache (sem a ponte window.CobraPauta): pede para recarregar.
  estado('indisponivel');
  mensagem('Atualizamos o site. Recarregue a página para entrar.', 'erro');
} else if (!firebaseConfig.apiKey || !firebaseConfig.appId) {
  estado('indisponivel');
} else {
  iniciar().catch((e) => {
    console.error(e);
    estado('indisponivel');
    mensagem('Não foi possível carregar o login agora. Recarregue a página.', 'erro');
  });
}

async function iniciar() {
  const [{ initializeApp }, A, F] = await Promise.all([
    import(`${CDN}/firebase-app.js`),
    import(`${CDN}/firebase-auth.js`),
    import(`${CDN}/firebase-firestore.js`),
  ]);
  const app = initializeApp(firebaseConfig);
  const auth = A.getAuth(app);
  auth.languageCode = 'pt';
  const db = F.getFirestore(app);
  let usuario = null;
  let perfil = null;
  let pararAvisos = null;
  let timerPessoas = null;

  estado('carregando');

  // ---------- Formulário de e-mail e senha ----------
  let modoForm = 'entrar';
  const form = $('#contaForm');
  const botaoForm = $('#contaSubmit');
  document.querySelectorAll('[data-aba]').forEach((b) => b.addEventListener('click', () => {
    modoForm = b.dataset.aba;
    document.querySelectorAll('[data-aba]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    botaoForm.textContent = modoForm === 'criar' ? 'Criar conta' : 'Entrar';
    $('#contaSenha').autocomplete = modoForm === 'criar' ? 'new-password' : 'current-password';
    $('#contaSenhaDica').hidden = modoForm !== 'criar';
    $('#contaEsqueci').hidden = modoForm === 'criar';
    mensagem('');
  }));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('#contaEmail').value.trim();
    const senha = $('#contaSenha').value;
    if (modoForm === 'criar' && senha.length < 8) return mensagem('Use uma senha com pelo menos 8 caracteres.', 'erro');
    botaoForm.disabled = true;
    try {
      if (modoForm === 'criar') {
        const cred = await A.createUserWithEmailAndPassword(auth, email, senha);
        await A.sendEmailVerification(cred.user, { url: URL_VOLTA });
      } else {
        await A.signInWithEmailAndPassword(auth, email, senha);
      }
      form.reset();
      mensagem('');
    } catch (err) {
      mensagem(traduz(err), 'erro');
    } finally {
      botaoForm.disabled = false;
    }
  });

  $('#contaEsqueci').addEventListener('click', async () => {
    const email = $('#contaEmail').value.trim();
    if (!email) { $('#contaEmail').focus(); return mensagem('Digite seu e-mail acima e toque de novo em "Esqueci minha senha".', 'erro'); }
    try {
      await A.sendPasswordResetEmail(auth, email, { url: URL_VOLTA });
    } catch (err) {
      if (err.code === 'auth/invalid-email') return mensagem(traduz(err), 'erro');
    }
    mensagem(`Se existir uma conta com ${email}, enviamos um link para criar uma nova senha. Confira também o spam.`, 'ok');
  });

  // ---------- Google ----------
  $('#contaGoogle').addEventListener('click', async () => {
    const provider = new A.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      await A.signInWithPopup(auth, provider);
    } catch (err) {
      if (err.code === 'auth/popup-blocked' || err.code === 'auth/operation-not-supported-in-this-environment') {
        await A.signInWithRedirect(auth, provider);
      } else {
        mensagem(traduz(err), 'erro');
      }
    }
  });
  A.getRedirectResult(auth).catch((err) => mensagem(traduz(err), 'erro'));

  // ---------- Verificação de e-mail ----------
  $('#contaReenviar').addEventListener('click', async () => {
    try {
      await A.sendEmailVerification(auth.currentUser, { url: URL_VOLTA });
      mensagem('Enviamos um novo link. Confira também o spam.', 'ok');
    } catch (err) { mensagem(traduz(err), 'erro'); }
  });
  $('#contaJaVerifiquei').addEventListener('click', async () => {
    await auth.currentUser.reload();
    await auth.currentUser.getIdToken(true);
    if (auth.currentUser.emailVerified) entrou(auth.currentUser);
    else mensagem('Ainda não encontramos a confirmação. Abra o link do e-mail e toque aqui de novo.', 'erro');
  });

  document.querySelectorAll('[data-sair]').forEach((b) => b.addEventListener('click', () => A.signOut(auth)));

  // ---------- Estado de login ----------
  A.onAuthStateChanged(auth, (u) => {
    if (pararAvisos) { pararAvisos(); pararAvisos = null; }
    usuario = null;
    perfil = null;
    if (!u) {
      CP.state.logado = false;
      CP.setPessoasReais(null);
      CP.setSeguindo([]);
      ui.navLogin.textContent = 'Entrar';
      estado('deslogado');
      return;
    }
    ui.navLogin.textContent = 'Sua conta';
    const usaSenha = u.providerData.some((p) => p.providerId === 'password');
    if (usaSenha && !u.emailVerified) {
      $('#contaVerificarEmail').textContent = u.email;
      estado('verificar');
      return;
    }
    entrou(u);
  });

  async function entrou(u) {
    try {
      usuario = u;
      CP.state.logado = true;
      $('#contaQuem').textContent = u.email;
      $('#contaAvatar').textContent = (u.displayName || u.email || '?').slice(0, 1).toUpperCase();
      estado('logado');
      mensagem('');
      // Depois de clicar no link de confirmação, o usuário já está verificado,
      // mas o token guardado no navegador pode continuar dizendo que não (vale até 1 hora).
      // As regras do Firestore leem o token, então renovamos antes de acessar o banco.
      const token = await u.getIdTokenResult();
      if (u.emailVerified && token.claims.email_verified !== true) await u.getIdToken(true);
      await garantirPerfil(u);
      await Promise.all([carregarPautas(), carregarSeguindo()]);
      await carregarPessoas();
      assinarAvisos();
    } catch (err) {
      console.error('Falha ao carregar a conta:', err?.code, err?.message);
      mensagem(`Não conseguimos carregar sua conta. Recarregue a página. (código: ${err?.code || 'desconhecido'})`, 'erro');
    }
  }

  const refUsuario = () => F.doc(db, 'usuarios', usuario.uid);

  async function garantirPerfil(u) {
    const ref = refUsuario();
    const snap = await F.getDoc(ref);
    const provedores = u.providerData.map((p) => p.providerId);
    if (!snap.exists()) {
      perfil = { email: u.email, provedores, canaisAviso: { email: true, push: false }, fcmTokens: [] };
      await F.setDoc(ref, { ...perfil, criadoEm: F.serverTimestamp() });
      // Primeiro acesso: guarda as pautas que a pessoa já tinha marcado no site.
      const batch = F.writeBatch(db);
      for (const id of CP.state.selecionadas) {
        batch.set(F.doc(db, 'usuarios', u.uid, 'pautas', id), { pautaId: id, desde: F.serverTimestamp() });
      }
      await batch.commit();
    } else {
      perfil = snap.data();
      const mudou = provedores.join() !== (perfil.provedores || []).join();
      if (mudou) await F.updateDoc(ref, { provedores });
    }
    $('#canalEmail').checked = !!perfil.canaisAviso?.email;
    $('#canalPush').checked = !!perfil.canaisAviso?.push && localStorageGet('cp-fcm-token') !== null;
    atualizarDicaPush();
  }

  async function carregarPautas() {
    const snap = await F.getDocs(F.collection(db, 'usuarios', usuario.uid, 'pautas'));
    CP.setSelecionadas(snap.docs.map((d) => d.id));
  }

  async function carregarSeguindo() {
    const snap = await F.getDocs(F.collection(db, 'usuarios', usuario.uid, 'seguindo'));
    CP.setSeguindo(snap.docs.map((d) => d.id));
  }

  async function carregarPessoas() {
    const ids = [...CP.state.selecionadas].slice(0, 30);
    if (!ids.length) return CP.setPessoasReais(null);
    try {
      const q = F.query(F.collection(db, 'pessoas'), F.where('pautaIds', 'array-contains-any', ids), F.limit(60));
      const snap = await F.getDocs(q);
      const lista = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      CP.setPessoasReais(lista.length ? lista : null);
    } catch (err) {
      console.error(err);
      CP.setPessoasReais(null);
    }
  }

  // Ganchos chamados pelo app.js
  CP.onPautaToggle = async (id, on) => {
    if (!usuario) return;
    const ref = F.doc(db, 'usuarios', usuario.uid, 'pautas', id);
    try {
      if (on) await F.setDoc(ref, { pautaId: id, desde: F.serverTimestamp() });
      else await F.deleteDoc(ref);
    } catch (err) {
      console.error(err);
      CP.toast('Não foi possível salvar sua pauta. Tente de novo.');
    }
    clearTimeout(timerPessoas);
    timerPessoas = setTimeout(carregarPessoas, 600);
  };

  CP.onSeguirToggle = async (id, on) => {
    if (!usuario) return;
    const ref = F.doc(db, 'usuarios', usuario.uid, 'seguindo', id);
    try {
      if (on) await F.setDoc(ref, { pessoaId: id, desde: F.serverTimestamp() });
      else await F.deleteDoc(ref);
      CP.toast(on ? 'Pronto, você vai receber as novidades dessa pessoa.' : 'Você deixou de seguir.');
    } catch (err) {
      console.error(err);
      CP.toast('Não foi possível salvar. Tente de novo.');
    }
  };

  // ---------- Canais de aviso ----------
  $('#canalEmail').addEventListener('change', async (e) => {
    try {
      await F.updateDoc(refUsuario(), { 'canaisAviso.email': e.target.checked });
      CP.toast(e.target.checked ? 'Avisos por e-mail ligados.' : 'Avisos por e-mail desligados.');
    } catch {
      e.target.checked = !e.target.checked;
      CP.toast('Não foi possível salvar. Tente de novo.');
    }
  });

  $('#canalPush').addEventListener('change', async (e) => {
    const ligar = e.target.checked;
    e.target.disabled = true;
    try {
      if (ligar) await ativarPush();
      else await desativarPush();
    } catch (err) {
      e.target.checked = !ligar;
      CP.toast(err.message || 'Não foi possível mudar as notificações.');
    } finally {
      e.target.disabled = false;
      atualizarDicaPush();
    }
  });

  function atualizarDicaPush() {
    const dica = $('#canalPushDica');
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    const instalado = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    if (!('Notification' in window) && ios && !instalado) {
      dica.textContent = 'No iPhone, adicione o site à Tela de Início (Compartilhar → Adicionar à Tela de Início) e abra por lá para ativar.';
    } else if ('Notification' in window && Notification.permission === 'denied') {
      dica.textContent = 'As notificações estão bloqueadas neste navegador. Libere nas configurações do site.';
    } else if (perfil?.canaisAviso?.push && localStorageGet('cp-fcm-token') === null) {
      dica.textContent = 'Ligado em outro aparelho. Ative aqui para receber também neste.';
    } else {
      dica.textContent = 'Notificação no celular ou computador a cada novidade.';
    }
  }

  async function messagingPronto() {
    const M = await import(`${CDN}/firebase-messaging.js`);
    if (!(await M.isSupported())) throw new Error('Este navegador não aceita notificações push. No iPhone, adicione o site à Tela de Início.');
    if (!VAPID_KEY) throw new Error('Push ainda não configurado.');
    const params = new URLSearchParams({ c: JSON.stringify(firebaseConfig) });
    const reg = await navigator.serviceWorker.register(`firebase-messaging-sw.js?${params}`, { scope: './' });
    return { M, messaging: M.getMessaging(app), reg };
  }

  async function ativarPush() {
    const permissao = await Notification.requestPermission();
    if (permissao !== 'granted') throw new Error('Você não permitiu as notificações.');
    const { M, messaging, reg } = await messagingPronto();
    const token = await M.getToken(messaging, { vapidKey: VAPID_KEY, serviceWorkerRegistration: reg });
    await F.updateDoc(refUsuario(), { fcmTokens: F.arrayUnion(token), 'canaisAviso.push': true });
    localStorageSet('cp-fcm-token', token);
    perfil.canaisAviso.push = true;
    M.onMessage(messaging, (p) => CP.toast(p.notification?.title || 'Nova atualização nas suas pautas'));
    CP.toast('Notificações ligadas neste aparelho.');
  }

  async function desativarPush() {
    const token = localStorageGet('cp-fcm-token');
    const dados = { 'canaisAviso.push': false };
    if (token) dados.fcmTokens = F.arrayRemove(token);
    await F.updateDoc(refUsuario(), dados);
    try {
      const { M, messaging } = await messagingPronto();
      await M.deleteToken(messaging);
    } catch { /* sem suporte: nada a apagar */ }
    localStorageSet('cp-fcm-token', null);
    perfil.canaisAviso.push = false;
    CP.toast('Notificações desligadas.');
  }

  // ---------- Seus avisos ----------
  function assinarAvisos() {
    const q = F.query(F.collection(db, 'usuarios', usuario.uid, 'avisos'), F.orderBy('criadoEm', 'desc'), F.limit(50));
    pararAvisos = F.onSnapshot(q, (snap) => {
      const lista = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderAvisos(lista);
    }, (err) => console.error(err));
  }

  const fmtData = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function renderAvisos(lista) {
    const naoLidos = lista.filter((a) => !a.lido).length;
    $('#avisosCount').textContent = naoLidos ? `${naoLidos} não lido${naoLidos > 1 ? 's' : ''}` : 'Tudo lido';
    $('#avisosLerTodos').hidden = !naoLidos;
    const ul = $('#avisosLista');
    if (!lista.length) {
      ul.innerHTML = '<li class="empty">Nenhum aviso ainda. Quando um projeto das suas pautas andar, ele aparece aqui.</li>';
      return;
    }
    ul.innerHTML = lista.map((a) => `
      <li class="aviso${a.lido ? ' is-lido' : ''}">
        <span class="aviso__tipo">${a.tipo === 'nova-proposicao' ? 'Nova proposição' : 'Tramitação'}${a.criadoEm ? ' · ' + esc(fmtData.format(a.criadoEm.toDate())) : ''}</span>
        <h4>${esc(a.titulo)}</h4>
        <p>${esc(a.texto)}</p>
        <div class="aviso__acoes">
          ${a.url ? `<a class="link" href="${esc(a.url)}" target="_blank" rel="noopener">Ver na fonte oficial →</a>` : ''}
          ${a.lido ? '' : `<button class="link link--btn" data-lido="${esc(a.id)}">Marcar como lido</button>`}
        </div>
      </li>`).join('');
  }

  $('#avisosLista').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-lido]');
    if (!b) return;
    b.disabled = true;
    try { await F.updateDoc(F.doc(db, 'usuarios', usuario.uid, 'avisos', b.dataset.lido), { lido: true }); }
    catch { b.disabled = false; CP.toast('Não foi possível marcar. Tente de novo.'); }
  });

  $('#avisosLerTodos').addEventListener('click', async () => {
    const snap = await F.getDocs(F.query(F.collection(db, 'usuarios', usuario.uid, 'avisos'), F.where('lido', '==', false), F.limit(200)));
    const batch = F.writeBatch(db);
    snap.docs.forEach((d) => batch.update(d.ref, { lido: true }));
    await batch.commit();
  });
}

function localStorageGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function localStorageSet(k, v) { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* sem storage */ } }
