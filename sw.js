'use strict';
// Chạy không cần mạng. Mỗi lần đăng bản mới phải tăng VER (trùng APP_VER trong app.js).
const VER = 'v3';
const APP = 'tstm-app-';       // tên miền github.io dùng chung với app khác: chỉ đụng kho của mình
const SHARED = 'tstm-shared';
const TRANH = 'tstm-tranh';    // tranh lớn: tải khi cần, giữ qua các bản mới
const FILES = [
  './',
  'ondinh.js', 'bo.js', 'giaodien.js', 'app.js', 'cuonhut.js', 'cauhay.js', 'chamsoc.js',
  'tranh/nho/ca-phe.webp',
  'tranh/nho/ca-thang-tu.webp',
  'tranh/nho/da-lat.webp',
  'tranh/nho/dem-am.webp',
  'tranh/nho/den-tuyen.webp',
  'tranh/nho/doan-ngo.webp',
  'tranh/nho/dong.webp',
  'tranh/nho/gia-dinh.webp',
  'tranh/nho/giang-sinh.webp',
  'tranh/nho/giay-co.webp',
  'tranh/nho/gio-to.webp',
  'tranh/nho/ha.webp',
  'tranh/nho/halloween.webp',
  'tranh/nho/hoa-binh.webp',
  'tranh/nho/lao-dong.webp',
  'tranh/nho/mua-dem.webp',
  'tranh/nho/nam-moi.webp',
  'tranh/nho/ngay-30-4.webp',
  'tranh/nho/ngay-cua-me.webp',
  'tranh/nho/nguyen-tieu.webp',
  'tranh/nho/nha-giao.webp',
  'tranh/nho/ong-tao.webp',
  'tranh/nho/phu-nu-vn.webp',
  'tranh/nho/phuc-sinh.webp',
  'tranh/nho/quoc-khanh.webp',
  'tranh/nho/quoc-te-dan-ong.webp',
  'tranh/nho/quoc-te-phu-nu.webp',
  'tranh/nho/rung-thong.webp',
  'tranh/nho/sach-the-gioi.webp',
  'tranh/nho/sach-vn.webp',
  'tranh/nho/sinh-nhat.webp',
  'tranh/nho/ta-on.webp',
  'tranh/nho/tet.webp',
  'tranh/nho/thay-thuoc.webp',
  'tranh/nho/thieu-nhi.webp',
  'tranh/nho/thu.webp',
  'tranh/nho/tinh-ban.webp',
  'tranh/nho/trai-dat.webp',
  'tranh/nho/valentine.webp',
  'tranh/nho/vu-lan.webp',
  'tranh/nho/xuan.webp',
  'fonts/BeVietnamPro-0.woff2',
  'fonts/BeVietnamPro-1.woff2',
  'fonts/BeVietnamPro-10.woff2',
  'fonts/BeVietnamPro-11.woff2',
  'fonts/BeVietnamPro-2.woff2',
  'fonts/BeVietnamPro-3.woff2',
  'fonts/BeVietnamPro-4.woff2',
  'fonts/BeVietnamPro-5.woff2',
  'fonts/BeVietnamPro-6.woff2',
  'fonts/BeVietnamPro-7.woff2',
  'fonts/BeVietnamPro-8.woff2',
  'fonts/BeVietnamPro-9.woff2',
  'fonts/Literata-12.woff2',
  'fonts/Literata-13.woff2',
  'fonts/Literata-14.woff2',
  'fonts/Literata-15.woff2',
  'fonts/Literata-16.woff2',
  'fonts/Literata-17.woff2',
  'fonts/Literata-18.woff2',
  'fonts/Literata-19.woff2',
  'fonts/Literata-20.woff2',
  'fonts/NotoSerif-21.woff2',
  'fonts/NotoSerif-22.woff2',
  'fonts/NotoSerif-23.woff2',
  'fonts/NotoSerif-24.woff2',
  'fonts/NotoSerif-25.woff2',
  'fonts/NotoSerif-26.woff2',
  'fonts/NotoSerif-27.woff2',
  'fonts/NotoSerif-28.woff2',
  'fonts/NotoSerif-29.woff2',
  'fonts/fonts.css',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon.svg',
  'index.html',
  'manifest.webmanifest',
  'nghe.js',
  'saoluu.js',
  'style.css',
  'vendor/jszip.min.js',
  'vendor/pdf.min.js',
  'vendor/pdf.worker.min.js',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(APP + VER)
    .then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith(APP) && k !== APP + VER).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Chia sẻ file từ app khác vào Trang Sách
async function receive(req) {
  const c = await caches.open(SHARED);
  let i = 0;
  for (const f of (await req.formData()).getAll('book')) {
    if (f instanceof File) await c.put('./shared/' + Date.now() + '-' + i++, new Response(f, { headers: { 'content-type': f.type || 'application/octet-stream', 'x-name': encodeURIComponent(f.name) } }));
  }
  return Response.redirect('./?shared=1', 303);
}

self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || !u.href.startsWith(self.registration.scope)) return;
  if (e.request.method === 'POST' && u.pathname.endsWith('/share-target')) { e.respondWith(receive(e.request)); return; }
  if (e.request.method !== 'GET') return;
  if (/\/tranh\/[^/]+\.webp$/.test(u.pathname)) {
    e.respondWith(caches.open(TRANH).then(async c => {
      const co = await c.match(e.request);
      if (co) return co;
      const r = await fetch(e.request);
      if (r.ok) c.put(e.request, r.clone()).catch(() => {});
      return r;
    }));
    return;
  }
  e.respondWith(caches.open(APP + VER)
    .then(c => c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true }))
    .then(r => r || fetch(e.request)));
});
