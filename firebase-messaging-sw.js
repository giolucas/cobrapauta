// Service worker do push (Firebase Cloud Messaging).
// No GitHub Pages ele fica em /cobrapauta/firebase-messaging-sw.js e é registrado com escopo /cobrapauta/.
// A configuração do Firebase chega pela URL de registro (?c=...), para não duplicar chaves aqui.
importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');

let config = {};
try { config = JSON.parse(new URL(self.location.href).searchParams.get('c') || '{}'); } catch (e) { config = {}; }

if (config.apiKey) {
  firebase.initializeApp(config);
  // Mensagens com "notification" são exibidas automaticamente pelo SDK;
  // o clique abre o link de webpush.fcmOptions.link (a seção "Sua conta").
  firebase.messaging();
}
