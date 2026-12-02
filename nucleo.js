// CobraPauta — peças compartilhadas entre a página inicial (firebase.js) e o painel (painel.js).

// Configuração do web app do Firebase (pública por natureza; a proteção fica nas regras do Firestore).
export const firebaseConfig = {
  apiKey: 'AIzaSyCMEZyJNEAnhIsGXHSckLGFWLDOJAhVKO8',
  authDomain: 'cobrapauta.firebaseapp.com',
  projectId: 'cobrapauta',
  storageBucket: 'cobrapauta.firebasestorage.app',
  messagingSenderId: '102750458202',
  appId: '1:102750458202:web:ccd2b09174560218b96363',
};
// Chave pública VAPID (Cloud Messaging → Certificados push da Web).
export const VAPID_KEY = 'BEpk8ef-Aa6yx5cAgmpwpeI3uRG94poaE6DmXYNCy5renUkL0ApXkY7ZODdtg7CIfPdE-23Zov4kImL_xt2YWpU';

const FIREBASE_CDN = 'https://www.gstatic.com/firebasejs/10.14.1';
const FLUENT_CDN = 'https://cdn.jsdelivr.net/npm/@fluentui/web-components@3.1.3/+esm';
const TOKENS_CDN = 'https://cdn.jsdelivr.net/npm/@fluentui/tokens@1.0.0-alpha.24/+esm';

/** Carrega Firebase App, Auth e Firestore. */
export async function carregarFirebase() {
  const [{ initializeApp }, A, F] = await Promise.all([
    import(`${FIREBASE_CDN}/firebase-app.js`),
    import(`${FIREBASE_CDN}/firebase-auth.js`),
    import(`${FIREBASE_CDN}/firebase-firestore.js`),
  ]);
  const app = initializeApp(firebaseConfig);
  const auth = A.getAuth(app);
  auth.languageCode = 'pt';
  return { app, auth, db: F.getFirestore(app), A, F };
}

export const carregarMessaging = () => import(`${FIREBASE_CDN}/firebase-messaging.js`);

/**
 * Depois de clicar no link de confirmação, o usuário já está verificado, mas o token
 * guardado pode continuar com email_verified=false (vale até 1 hora). As regras leem o token.
 */
export async function renovarTokenSePreciso(u) {
  const token = await u.getIdTokenResult();
  if (u.emailVerified && token.claims.email_verified !== true) await u.getIdToken(true);
}

/** Garante usuarios/{uid}; no primeiro acesso grava as pautas iniciais. Devolve o perfil. */
export async function garantirPerfil({ db, F }, u, pautasIniciais = []) {
  const ref = F.doc(db, 'usuarios', u.uid);
  const snap = await F.getDoc(ref);
  const provedores = u.providerData.map((p) => p.providerId);
  if (!snap.exists()) {
    const perfil = { email: u.email, provedores, canaisAviso: { email: true, push: false }, fcmTokens: [] };
    await F.setDoc(ref, { ...perfil, criadoEm: F.serverTimestamp() });
    if (pautasIniciais.length) {
      const batch = F.writeBatch(db);
      for (const id of pautasIniciais) batch.set(F.doc(db, 'usuarios', u.uid, 'pautas', id), { pautaId: id, desde: F.serverTimestamp() });
      await batch.commit();
    }
    return perfil;
  }
  const perfil = snap.data();
  if (provedores.join() !== (perfil.provedores || []).join()) await F.updateDoc(ref, { provedores });
  return perfil;
}

// ---------- Fluent 2 com as cores do CobraPauta ----------
// Escala da marca gerada a partir do roxo #6D3FE8 (posição 80, a cor principal no tema claro).
const MARCA = {
  10: '#0F0828', 20: '#1C0F45', 30: '#29165F', 40: '#361C7B', 50: '#432398', 60: '#502AB5',
  70: '#5E33D0', 80: '#6D3FE8', 90: '#7D55EB', 100: '#8D6BEE', 110: '#9D81F1', 120: '#AD97F3',
  130: '#BEADF6', 140: '#CEC4F8', 150: '#DEDAFB', 160: '#EFEEFD',
};
const COMPONENTES = [
  'Avatar', 'Badge', 'Button', 'AnchorButton', 'Checkbox', 'CounterBadge', 'Divider', 'Drawer', 'DrawerBody',
  'Dropdown', 'Listbox', 'DropdownOption', 'Field', 'Label', 'Link', 'MessageBar', 'Spinner', 'Switch', 'Tab', 'Tablist',
  'Text', 'TextInput', 'ToggleButton', 'Tooltip',
];

/** Registra os componentes Fluent usados e aplica o tema (claro ou escuro, conforme o sistema). */
export async function carregarFluent() {
  const [Fl, T] = await Promise.all([import(FLUENT_CDN), import(TOKENS_CDN)]);
  for (const nome of COMPONENTES) {
    try { if (Fl[nome] && Fl[`${nome}Definition`]) Fl[nome].define(Fl[`${nome}Definition`]); } catch { /* já registrado */ }
  }
  const claro = T.createLightTheme(MARCA);
  const escuro = { ...T.createDarkTheme(MARCA), colorBrandForeground1: MARCA[110], colorBrandForeground2: MARCA[120] };
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const aplicar = () => {
    Fl.setTheme(mq.matches ? escuro : claro);
    document.documentElement.dataset.tema = mq.matches ? 'escuro' : 'claro';
  };
  aplicar();
  mq.addEventListener('change', aplicar);
  return Fl;
}

export const ROTULO_NIVEL = { municipal: 'Municipal', estadual: 'Estadual', federal: 'Federal' };
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const iniciais = (n) => String(n || '?').split(/\s+/).filter(Boolean).map((p) => p[0]).slice(0, 2).join('').toUpperCase();

export function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
export function lsSet(k, v) { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* sem storage */ } }
