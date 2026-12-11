importScripts('https://www.gstatic.com/firebasejs/10.13.2/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.13.2/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: 'AIzaSyCLEFTWccfqcvghddMyQGOIP7SXxo-zbgo',
  authDomain: 'hustle-hall-transport.firebaseapp.com',
  projectId: 'hustle-hall-transport',
  storageBucket: 'hustle-hall-transport.firebasestorage.app',
  messagingSenderId: '432217667968',
  appId: '1:432217667968:web:42c2037f3a04cf0a05e965'
});

firebase.messaging().onBackgroundMessage((payload) => {
  if (payload.data?.hhtTest === '1') return; // Firebase already shows notification payloads in the background.
  self.registration.showNotification(payload.notification?.title || 'Hustle Hall Transport', {
    body: payload.notification?.body || 'You have a new update.',
    icon: './icon-192.png',
    data: { url: 'admin.html' }
  });
});

const CACHE_NAME = 'hustle-hall-v63';
const APP_FILES = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './push.js',
  './manifest.webmanifest',
  './logo.JPG',
  './logo.png',
  './icon-192.png',
  './icon-512.png',
  './login.html',
  './signup.html',
  './portal.html',
  './ride-booking.html',
  './package-booking.html',
  './tracking.html',
  './faq.html',
  './receipt.html',
  './admin.html',
  './admin-login.html',
  './driver.html',
  './auth.html'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_FILES)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))));
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const needsFreshCode = event.request.mode === 'navigate' || /\.(?:html|js|css)$/.test(url.pathname);
  if (needsFreshCode) {
    event.respondWith((async () => {
      try {
        const response = await fetch(event.request);
        if (response.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(event.request, response.clone());
        }
        return response;
      } catch {
        return (await caches.match(event.request)) || Response.error();
      }
    })());
    return;
  }
  event.respondWith(caches.match(event.request).then((cached) => cached || fetch(event.request)));
});

