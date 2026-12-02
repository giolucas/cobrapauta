// Cria/atualiza a coleção `pautas` no Firestore a partir de scripts/pautas.json.
// Os ids precisam ser os mesmos de PAUTAS em app.js (são os ids dos chips do site).
// Uso: FIREBASE_SERVICE_ACCOUNT='{...}' node semear-pautas.mjs  (ou pelo workflow, com "semear_pautas").
import { readFile } from 'node:fs/promises';

const bruto = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!bruto) { console.error('FIREBASE_SERVICE_ACCOUNT não definido.'); process.exit(1); }
let conta;
try { conta = JSON.parse(bruto); } catch { console.error('FIREBASE_SERVICE_ACCOUNT não é um JSON válido.'); process.exit(1); }

const admin = (await import('firebase-admin')).default;
admin.initializeApp({ credential: admin.credential.cert(conta) });
const db = admin.firestore();

const pautas = JSON.parse(await readFile(new URL('./pautas.json', import.meta.url), 'utf8'));
const batch = db.batch();
for (const { id, ...dados } of pautas) {
  batch.set(db.collection('pautas').doc(id), {
    nome: dados.nome,
    curto: dados.curto,
    palavrasChave: dados.palavrasChave || [],
    ...(dados.codTemaCamara ? { codTemaCamara: Number(dados.codTemaCamara) } : {}),
    ativa: dados.ativa !== false,
  });
}
await batch.commit();
console.log(`${pautas.length} pautas gravadas: ${pautas.map((p) => p.id).join(', ')}`);
