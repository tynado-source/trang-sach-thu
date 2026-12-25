'use strict';

/* =====================================================================
   Trang Sách — đọc & nghe sách EPUB / TXT offline
   ===================================================================== */

const APP_VER = 'v3 · 25.12.26';   // sửa cùng lúc với VER trong sw.js

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------------------------- Khi chạy trong app Android (APK) ---------------------------- */
const NATIVE = window.AndroidApp || null;

function toast(msg, ms = 2400) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('on'), ms);
}
function loading(on, text = 'Đang mở sách…') {
  $('#loading').hidden = !on;
  $('#loadingText').textContent = text;
}

/* ---------------------------- Lưu trữ ---------------------------- */
const DB = (() => {
  let dbp;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('trang-sach-tm', 3);
    r.onupgradeneeded = () => {
      const names = r.result.objectStoreNames;
      if (!names.contains('books')) r.result.createObjectStore('books', { keyPath: 'id' });
      if (!names.contains('files')) r.result.createObjectStore('files');
      if (!names.contains('audio')) r.result.createObjectStore('audio');
      if (!names.contains('audioMeta')) r.result.createObjectStore('audioMeta', { keyPath: 'key' });
      if (!names.contains('notes')) r.result.createObjectStore('notes', { keyPath: 'id' });   // câu hay, dấu trang
    };
    r.onsuccess = () => {
      // kho bị hệ điều hành đóng giữa chừng: lần dùng sau tự mở lại
      r.result.onclose = () => { dbp = null; };
      r.result.onversionchange = () => { r.result.close(); dbp = null; };
      res(r.result);
    };
    r.onerror = () => { dbp = null; rej(r.error); };
  }));
  const run = async (store, mode, fn, again) => {
    const db = await open();
    let tx;
    try { tx = db.transaction(store, mode); }
    catch (e) { if (again || e.name !== 'InvalidStateError') throw e; dbp = null; return run(store, mode, fn, true); }
    return new Promise((res, rej) => {
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => res(req && req.result);
      tx.onerror = () => rej(tx.error);
      tx.onabort = () => rej(tx.error);
    });
  };
  return {
    allBooks: () => run('books', 'readonly', s => s.getAll()),
    getBook: id => run('books', 'readonly', s => s.get(id)),
    putBook: b => run('books', 'readwrite', s => s.put(b)),
    delBook: id => run('books', 'readwrite', s => s.delete(id)),
    getFile: id => run('files', 'readonly', s => s.get(id)),
    putFile: (id, blob) => run('files', 'readwrite', s => s.put(blob, id)),
    delFile: id => run('files', 'readwrite', s => s.delete(id)),
    getAudio: k => run('audio', 'readonly', s => s.get(k)),
    putAudio: (k, blob) => run('audio', 'readwrite', s => s.put(blob, k)),
    delAudio: k => run('audio', 'readwrite', s => s.delete(k)),
    clearAudio: () => run('audio', 'readwrite', s => s.clear()),
    allAudioMeta: () => run('audioMeta', 'readonly', s => s.getAll()),
    getAudioMeta: k => run('audioMeta', 'readonly', s => s.get(k)),
    putAudioMeta: m => run('audioMeta', 'readwrite', s => s.put(m)),
    delAudioMeta: k => run('audioMeta', 'readwrite', s => s.delete(k)),
    allNotes: () => run('notes', 'readonly', s => s.getAll()),
    putNote: n => run('notes', 'readwrite', s => s.put(n)),
    delNote: id => run('notes', 'readwrite', s => s.delete(id)),
    clearAudioMeta: () => run('audioMeta', 'readwrite', s => s.clear()),
  };
})();

const AI_STYLE = 'Người kể chuyện audio tiếng Việt, giọng ấm áp, truyền cảm, nhịp vừa phải; lời thoại thể hiện đúng cảm xúc nhân vật.';
// Câu dặn vùng miền: ngắn và giống hệt nhau ở mọi đoạn. Tài liệu Google khuyên tránh dặn dài hoặc kiểu
// "đừng đổi giọng" vì càng dễ làm giọng trôi.
const ACCENTS = {
  nam: 'Người Sài Gòn, nói giọng miền Nam Việt Nam.',
  bac: 'Người Hà Nội, nói giọng miền Bắc Việt Nam.',
};
const DEFAULTS = {
  fontSize: 19, lineHeight: '1.6', font: 'Literata', margin: '24', theme: 'chude', anim: 'flip', align: 'justify', rate: 1,
  aiVoice: 'Sulafat', aiModel: 'gemini-3.8-flash-tts', aiStyle: AI_STYLE, accent: 'nam', chunk: '8', preload: '1', onOut: 'tiep',
  bo: 'auto', dem: '', hieuUng: '1', sinhNhat: '', nen: '', nenVol: 45, cauHay: '1', mucTieu: '15',
  ten: '', ke: '1',
};
const S = Object.assign({}, DEFAULTS, (() => {
  try { return JSON.parse(localStorage.getItem('tstm-settings')) || {}; } catch { return {}; }
})());
if (S.theme === 'paper' && !('bo' in (JSON.parse(localStorage.getItem('tstm-settings') || '{}') || {}))) S.theme = 'chude';   // lên từ v1: trang chữ theo bộ giao diện
function saveSettings() { try { localStorage.setItem('tstm-settings', JSON.stringify(S)); } catch { /* bỏ qua */ } }
const FONTS = {
  'Literata': "'Literata', Georgia, serif",
  'Noto Serif': "'Noto Serif', Georgia, serif",
  'Be Vietnam Pro': "'Be Vietnam Pro', system-ui, sans-serif",
};

/* ---------------------------- Đọc file sách ---------------------------- */
const parseXML = t => new DOMParser().parseFromString(t, 'application/xml');
const dirOf = p => { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i + 1); };
function resolvePath(base, href) {
  href = (href || '').split('#')[0];
  try { href = decodeURIComponent(href); } catch { /* giữ nguyên */ }
  const out = [];
  for (const p of (base + href).split('/')) {
    if (p === '..') out.pop();
    else if (p && p !== '.') out.push(p);
  }
  return out.join('/');
}
function zipFile(zip, path) {
  if (!path) return null;
  const f = zip.file(path);
  if (f) return f;
  const key = Object.keys(zip.files).find(k => k.toLowerCase() === path.toLowerCase());
  return key ? zip.file(key) : null;
}

// Nhiều EPUB để cả cuốn trong một file. Cắt nhỏ ở ranh giới đoạn văn để lật trang luôn nhẹ.
const LONG = 40000;
function cutLong(html, len) {
  if (len <= LONG * 1.5) return [{ html, len }];
  let root = new DOMParser().parseFromString(html, 'text/html').body;
  const pieces = [];
  // khối nào to quá thì chui vào trong, lấy từng khối con
  const take = el => { for (const n of [...el.childNodes]) (n.nodeType === 1 && n.textContent.length > LONG && n.children.length > 1 ? take(n) : pieces.push(n)); };
  take(root);
  const parts = [];
  let box = document.createElement('div'), sum = 0;
  const close = () => { if (box.childNodes.length) parts.push({ html: box.innerHTML, len: sum }); box = document.createElement('div'); sum = 0; };
  for (const n of pieces) { const l = n.textContent.length; if (sum && sum + l > LONG) close(); box.append(n); sum += l; }
  close();
  return parts;
}
async function readEpub(data, withChapters) {
  if (!window.JSZip) throw new Error('Thiếu thư viện giải nén, hãy mở app khi có mạng một lần.');
  const zip = await JSZip.loadAsync(data);
  const text = async p => { const f = zipFile(zip, p); return f ? f.async('text') : ''; };
  const cont = await text('META-INF/container.xml');
  if (!cont) throw new Error('File EPUB không hợp lệ');
  const opfPath = parseXML(cont).querySelector('rootfile')?.getAttribute('full-path');
  const opf = parseXML(await text(opfPath));
  const base = dirOf(opfPath || '');
  const tags = n => [...opf.getElementsByTagNameNS('*', n)];

  const title = tags('title')[0]?.textContent.trim() || 'Không tên';
  const author = tags('creator').map(e => e.textContent.trim()).filter(Boolean).join(', ');
  const manifest = {};
  for (const it of tags('item')) {
    manifest[it.getAttribute('id')] = {
      href: resolvePath(base, it.getAttribute('href')),
      type: it.getAttribute('media-type') || '',
      props: it.getAttribute('properties') || '',
    };
  }
  let coverItem = Object.values(manifest).find(i => i.props.split(/\s+/).includes('cover-image'));
  if (!coverItem) {
    const m = tags('meta').find(m => m.getAttribute('name') === 'cover');
    if (m) coverItem = manifest[m.getAttribute('content')];
  }
  if (!coverItem) coverItem = Object.entries(manifest).find(([id, i]) => /cover/i.test(id + i.href) && i.type.startsWith('image/'))?.[1];
  let cover = null;
  if (coverItem && coverItem.type.startsWith('image/')) {
    const f = zipFile(zip, coverItem.href);
    if (f) cover = new Blob([await f.async('arraybuffer')], { type: coverItem.type });
  }
  if (!withChapters) return { title, author, cover };

  // Mục lục
  const toc = [];
  const navItem = Object.values(manifest).find(i => i.props.split(/\s+/).includes('nav'));
  if (navItem) {
    const doc = new DOMParser().parseFromString(await text(navItem.href), 'text/html');
    const navs = [...doc.getElementsByTagName('nav')];
    const nav = navs.find(n => /toc/.test(n.getAttribute('epub:type') || n.getAttribute('type') || n.getAttribute('role') || '')) || navs[0];
    if (nav) {
      for (const a of nav.querySelectorAll('a[href]')) {
        let depth = -1;
        for (let p = a.parentElement; p && p !== nav; p = p.parentElement) if (p.tagName === 'OL' || p.tagName === 'UL') depth++;
        const h = a.getAttribute('href');
        toc.push({ title: a.textContent.trim().replace(/\s+/g, ' '), href: resolvePath(dirOf(navItem.href), h), frag: h.split('#')[1] || '', depth: Math.max(0, depth) });
      }
    }
  }
  if (!toc.length) {
    const spineEl = tags('spine')[0];
    const ncx = manifest[spineEl?.getAttribute('toc')] || Object.values(manifest).find(i => i.type === 'application/x-dtbncx+xml');
    if (ncx) {
      const doc = parseXML(await text(ncx.href));
      for (const np of doc.getElementsByTagNameNS('*', 'navPoint')) {
        const label = np.getElementsByTagNameNS('*', 'text')[0]?.textContent.trim() || '';
        const src = np.getElementsByTagNameNS('*', 'content')[0]?.getAttribute('src') || '';
        let depth = 0;
        for (let p = np.parentElement; p && p.localName === 'navPoint'; p = p.parentElement) depth++;
        toc.push({ title: label, href: resolvePath(dirOf(ncx.href), src), frag: src.split('#')[1] || '', depth });
      }
    }
  }

  // Ảnh: chỉ ghi lại đường dẫn, lấy ra khi mở tới chương đó
  const types = {};
  const typeOf = new Map(Object.values(manifest).map(i => [i.href, i.type]));
  const imgUrl = path => { if (!zipFile(zip, path)) return false; types[path] = typeOf.get(path) || ''; return true; };

  const spine = tags('itemref').map(r => manifest[r.getAttribute('idref')]).filter(Boolean);
  const chapters = [];
  for (const it of spine) {
    if (!/html|xml/.test(it.type) && !/\.x?html?$/i.test(it.href)) continue;
    const raw = await text(it.href);
    if (!raw) continue;
    const { html, len, heading } = await sanitizeChapter(raw, dirOf(it.href), imgUrl);
    const tocTitle = toc.find(t => t.href === it.href)?.title;
    cutLong(html, len).forEach((p, i) => chapters.push({ href: it.href, ...p, title: tocTitle || heading || '', ...(i && { tiep: i + 1 }) }));
  }
  chapters.forEach((c, i) => { if (!c.title) c.title = i === 0 ? title : `Phần ${i + 1}`; else if (c.tiep) c.title += ` (${c.tiep})`; });
  const chOf = t => { const i = t.frag ? chapters.findIndex(c => c.href === t.href && c.html.includes(`="${t.frag}"`)) : -1; return i >= 0 ? i : chapters.findIndex(c => c.href === t.href); };

  const tocOut = toc
    .map(t => ({ title: t.title, depth: t.depth, frag: t.frag, ch: chOf(t) }))
    .filter(t => t.ch >= 0 && t.title);
  return {
    title, author, chapters,
    toc: tocOut.length ? tocOut : chapters.map((c, i) => ({ title: c.title, ch: i, depth: 0, frag: '' })),
    types,
  };
}

async function sanitizeChapter(raw, dir, imgUrl) {
  let doc = new DOMParser().parseFromString(raw, 'application/xhtml+xml');
  if (doc.getElementsByTagName('parsererror').length) doc = new DOMParser().parseFromString(raw, 'text/html');
  const body = doc.getElementsByTagName('body')[0] || doc.documentElement;
  for (const el of [...body.querySelectorAll('script,style,link,iframe,object,embed,form,input,button,textarea,select,audio,noscript,meta,title')]) el.remove();
  for (const el of body.querySelectorAll('*')) {
    for (const a of [...el.attributes]) {
      const n = a.name.toLowerCase();
      if (n.startsWith('on') || n === 'style' || ((n === 'width' || n === 'height') && el.localName === 'img')) el.removeAttribute(a.name);
    }
  }
  if (imgUrl) {
    for (const img of [...body.getElementsByTagName('img')]) {
      const src = img.getAttribute('src') || '';
      if (/^data:image\//i.test(src)) continue;
      const path = resolvePath(dir, src);
      if (!/^[a-z]+:/i.test(src) && imgUrl(path)) { img.removeAttribute('src'); img.removeAttribute('srcset'); img.setAttribute('data-anh', path); } else img.remove();
    }
    for (const im of [...body.getElementsByTagNameNS('http://www.w3.org/2000/svg', 'image')]) {
      const src = im.getAttribute('xlink:href') || im.getAttribute('href') || '';
      const path = resolvePath(dir, src);
      if (!/^[a-z]+:/i.test(src) && imgUrl(path)) { im.removeAttribute('href'); im.removeAttribute('xlink:href'); im.setAttribute('data-anh', path); } else im.remove();
    }
  }
  for (const a of [...body.querySelectorAll('a[href]')]) {
    const h = a.getAttribute('href');
    if (/^(https?:|mailto:)/i.test(h)) { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener'); }
    else {
      a.removeAttribute('href');
      if (!/^[a-z]+:/i.test(h)) a.setAttribute('data-link', (h.startsWith('#') ? '' : resolvePath(dir, h)) + (h.includes('#') ? '#' + h.split('#')[1] : ''));
    }
  }
  const box = document.createElement('div');
  for (const n of [...body.childNodes]) box.appendChild(document.importNode(n, true));
  const heading = box.querySelector('h1,h2,h3')?.textContent.trim().replace(/\s+/g, ' ').slice(0, 90) || '';
  const len = box.textContent.replace(/\s+/g, ' ').length;
  return { html: box.innerHTML, len, heading };
}

function decodeText(buf) {
  const b = new Uint8Array(buf.slice(0, 2));
  if (b[0] === 0xFF && b[1] === 0xFE) return new TextDecoder('utf-16le').decode(buf);
  if (b[0] === 0xFE && b[1] === 0xFF) return new TextDecoder('utf-16be').decode(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch { return new TextDecoder('windows-1258').decode(buf); }
}

const CHAPTER_RE = /^\s*(chương|chuong|chapter|hồi|hoi|quyển|quyen|phần|phan|tiết|mục|part)\s+([0-9]+|[ivxlcdm]+|một|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười)\b.{0,90}$/i;
function textToChapters(text, bookTitle) {
  text = text.replace(/\r\n?/g, '\n').replace(/^﻿/, '');
  const lines = text.split('\n');
  const parts = [];
  let cur = { title: '', lines: [] };
  for (const line of lines) {
    if (line.trim().length < 100 && CHAPTER_RE.test(line)) {
      if (cur.lines.some(l => l.trim()) || cur.title) parts.push(cur);
      cur = { title: line.trim(), lines: [] };
    } else cur.lines.push(line);
  }
  parts.push(cur);
  let chapters;
  if (parts.length >= 2) {
    chapters = parts.map((p, i) => ({ title: p.title || (i === 0 ? 'Mở đầu' : `Phần ${i + 1}`), paras: splitParas(p.lines), heading: !!p.title }));
  } else {
    const paras = splitParas(lines);
    chapters = [];
    let chunk = [], size = 0;
    for (const p of paras) {
      chunk.push(p); size += p.length;
      if (size > 16000) { chapters.push(chunk); chunk = []; size = 0; }
    }
    if (chunk.length || !chapters.length) chapters.push(chunk);
    chapters = chapters.map((paras, i) => ({ title: chapters.length === 1 ? bookTitle : `Phần ${i + 1}`, paras, heading: false }));
  }
  return chapters.map(c => {
    const html = (c.heading ? `<h2>${esc(c.title)}</h2>` : '') + c.paras.map(p => `<p>${esc(p)}</p>`).join('');
    return { title: c.title, html, len: c.paras.reduce((s, p) => s + p.length, 0) };
  });
}
function splitParas(lines) {
  const out = [];
  let buf = '';
  // TXT thường có 2 kiểu: mỗi dòng 1 đoạn, hoặc đoạn cách nhau bởi dòng trống.
  const blankSeparated = lines.filter(l => !l.trim()).length > lines.length * 0.3;
  for (const l of lines) {
    const t = l.trim();
    if (!t) { if (buf) { out.push(buf); buf = ''; } continue; }
    if (blankSeparated) buf = buf ? buf + ' ' + t : t;
    else out.push(t);
  }
  if (buf) out.push(buf);
  return out;
}

/* ---------------------------- PDF: lấy chữ ra rồi dàn trang lại ---------------------------- */
let pdfjsReady = null;
function loadPdfJs() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  return pdfjsReady || (pdfjsReady = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'vendor/pdf.min.js';
    s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js'; res(window.pdfjsLib); };
    s.onerror = () => { pdfjsReady = null; rej(new Error('không tải được bộ đọc PDF')); };
    document.head.append(s);
  }));
}

const median = arr => { if (!arr.length) return 0; const a = [...arr].sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };

// Gom các mẩu chữ của một trang thành từng dòng (từ trên xuống, trái sang phải)
function pdfPageLines(items) {
  const parts = items.filter(it => it.str && it.str.trim()).map(it => {
    const t = it.transform;
    return { s: it.str, x: t[4], y: t[5], h: Math.hypot(t[2], t[3]) || it.height || 10, w: it.width || 0 };
  }).sort((a, b) => (b.y - a.y) || (a.x - b.x));
  const lines = [];
  for (const p of parts) {
    const ln = lines.find(l => Math.abs(l.y - p.y) <= Math.max(l.h, p.h) * 0.45);
    if (ln) ln.parts.push(p);
    else lines.push({ y: p.y, h: p.h, parts: [p] });
  }
  for (const l of lines) {
    l.parts.sort((a, b) => a.x - b.x);
    let text = '', end = null;
    for (const p of l.parts) {
      if (end !== null && p.x - end > p.h * 0.2 && !/\s$/.test(text) && !/^\s/.test(p.s)) text += ' ';
      text += p.s;
      end = p.x + p.w;
    }
    l.text = text.replace(/\s+/g, ' ').trim();
    l.x0 = l.parts[0].x;
    l.x1 = end;
    l.h = median(l.parts.map(p => p.h));
    delete l.parts;
  }
  return lines.filter(l => l.text).sort((a, b) => b.y - a.y);
}

async function readPdf(blob, onProgress) {
  const lib = await loadPdfJs();
  const pdf = await lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false }).promise;
  const info = (await pdf.getMetadata().catch(() => null))?.info || {};
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    pages.push(pdfPageLines((await page.getTextContent()).items));
    page.cleanup();
    if (onProgress && (i % 5 === 0 || i === pdf.numPages)) onProgress(i, pdf.numPages);
  }
  // ảnh bìa: vẽ nhỏ trang 1
  let cover = null;
  try {
    const p1 = await pdf.getPage(1);
    const vp = p1.getViewport({ scale: 1 });
    const v2 = p1.getViewport({ scale: 360 / vp.width });
    const cv = document.createElement('canvas');
    cv.width = Math.round(v2.width); cv.height = Math.round(v2.height);
    await p1.render({ canvasContext: cv.getContext('2d'), viewport: v2 }).promise;
    cover = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85));
  } catch { /* không có bìa */ }
  // mục lục có sẵn trong PDF (nếu có)
  const outline = [];
  try {
    const walk = async (items, depth) => {
      for (const it of items || []) {
        let dest = it.dest;
        if (typeof dest === 'string') dest = await pdf.getDestination(dest);
        if (Array.isArray(dest) && dest[0]) {
          const page = typeof dest[0] === 'number' ? dest[0] : await pdf.getPageIndex(dest[0]);
          if (it.title && it.title.trim()) outline.push({ title: it.title.trim(), page, depth });
        }
        if (depth < 1) await walk(it.items, depth + 1);
      }
    };
    await walk(await pdf.getOutline(), 0);
  } catch { /* không có mục lục */ }
  const numPages = pdf.numPages;
  await pdf.destroy();
  return { info, pages, cover, outline, numPages };
}

// Ghép các dòng thành đoạn văn, bỏ số trang và dòng tiêu đề lặp lại ở đầu/cuối mỗi trang
function pdfParagraphs(pages) {
  const norm = s => s.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();
  const freq = new Map();
  for (const ls of pages) {
    const edge = new Set([...ls.slice(0, 2), ...ls.slice(-2)].map(l => norm(l.text)));
    edge.forEach(k => freq.set(k, (freq.get(k) || 0) + 1));
  }
  const minRep = Math.max(3, pages.length * 0.25);
  const isNoise = (l, i, n) => (i < 2 || i >= n - 2) && (
    /^[-–—\s]*(trang\s*)?(\d{1,4}|[ivxlcdm]{1,6})([\s/]*\d{1,4})?[-–—\s]*$/i.test(l.text) ||
    ((freq.get(norm(l.text)) || 0) >= minRep && l.text.length < 120));
  const clean = pages.map(ls => ls.filter((l, i) => !isNoise(l, i, ls.length)));

  const all = clean.flat();
  const medH = median(all.map(l => l.h)) || 10;
  const left = median(all.map(l => l.x0));
  const right = median(all.filter(l => l.text.length > 40).map(l => l.x1)) || Math.max(...all.map(l => l.x1), 0);
  const gaps = [];
  for (const ls of clean) for (let i = 1; i < ls.length; i++) { const g = ls[i - 1].y - ls[i].y; if (g > 0 && g < medH * 3) gaps.push(g); }
  const lineGap = median(gaps) || medH * 1.3;

  const paras = [];
  let cur = null, prev = null;
  clean.forEach((ls, pi) => {
    ls.forEach((l, li) => {
      const heading = l.text.length < 100 && (l.h > medH * 1.3 || CHAPTER_RE.test(l.text));
      const samePage = prev && li > 0;
      const bigGap = samePage && (prev.y - l.y) > lineGap * 1.6;
      const indent = l.x0 > left + medH * 0.8 && l.x0 < left + medH * 6;
      const prevShort = prev && prev.x1 < right - medH * 2.5 && /[.!?:…"”»)\]]$/.test(prev.text);
      const centered = l.x0 > left + medH * 6;
      if (!cur || heading || cur.heading || bigGap || indent || prevShort || centered) {
        cur = { text: l.text, heading, page: pi };
        paras.push(cur);
      } else if (/[\p{L}]-$/u.test(cur.text) && /^\p{Ll}/u.test(l.text)) {
        cur.text = cur.text.slice(0, -1) + l.text;   // nối chữ bị ngắt dòng bằng gạch nối
      } else {
        cur.text += ' ' + l.text;
      }
      prev = l;
    });
  });
  return paras;
}

function pdfToChapters(data, bookTitle) {
  const paras = pdfParagraphs(data.pages);
  const mk = (title, ps, withHeading) => ({ title, paras: ps.map(p => ({ t: p.text, h: p.heading })), withHeading });
  let chapters = [];
  const ol = data.outline.filter(o => o.depth === 0).sort((a, b) => a.page - b.page);
  if (ol.length >= 2) {
    // theo mục lục có sẵn trong PDF
    const first = paras.filter(p => p.page < ol[0].page);
    if (first.some(p => p.text.length > 0)) chapters.push(mk('Mở đầu', first, false));
    ol.forEach((o, i) => {
      const end = i + 1 < ol.length ? ol[i + 1].page : Infinity;
      const ps = paras.filter(p => p.page >= o.page && p.page < end);
      if (ps.length) chapters.push(mk(o.title, ps, false));
    });
  } else {
    // tự nhận ra "Chương 1", "Chapter 2"…
    const starts = paras.map((p, i) => (p.heading && CHAPTER_RE.test(p.text) ? i : -1)).filter(i => i >= 0);
    if (starts.length >= 2) {
      if (starts[0] > 0) chapters.push(mk('Mở đầu', paras.slice(0, starts[0]), false));
      starts.forEach((s, k) => chapters.push(mk(paras[s].text, paras.slice(s + 1, starts[k + 1] ?? paras.length), true)));
    } else {
      let chunk = [], size = 0;
      for (const p of paras) {
        chunk.push(p); size += p.text.length;
        if (size > 16000) { chapters.push(chunk); chunk = []; size = 0; }
      }
      if (chunk.length || !chapters.length) chapters.push(chunk);
      chapters = chapters.map((ps, i, arr) => mk(arr.length === 1 ? bookTitle : `Phần ${i + 1}`, ps, false));
    }
  }
  return chapters;
}

function pdfChaptersToBook(stored, rec) {
  const chapters = stored.chapters.map(c => {
    const body = c.paras.map(p => (p.h ? `<h3>${esc(p.t)}</h3>` : `<p>${esc(p.t)}</p>`)).join('');
    return {
      title: c.title,
      html: (c.withHeading ? `<h2>${esc(c.title)}</h2>` : '') + body,
      len: c.paras.reduce((s, p) => s + p.t.length, 0),
    };
  });
  return { title: rec.title, author: rec.author, chapters, toc: chapters.map((c, i) => ({ title: c.title, ch: i, depth: 0, frag: '' })), urls: [] };
}

// tên trong thông tin PDF hay là rác kiểu "Microsoft Word - abc.docx"
function cleanPdfTitle(t) {
  t = String(t || '').replace(/^Microsoft\s+\w+\s*-\s*/i, '').replace(/\.(docx?|pdf|odt|rtf|indd)$/i, '').trim();
  return /^(untitled|document|\d+)$/i.test(t) || t.length < 2 ? '' : t;
}

function guessFormat(name, type, head) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (ext === 'pdf' || type === 'application/pdf') return 'pdf';
  if (head && head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46) return 'pdf'; // %PDF
  if (ext === 'epub' || type === 'application/epub+zip') return 'epub';
  if (ext === 'txt' || type.startsWith('text/plain')) return 'txt';
  if (/^x?html?$/.test(ext) || type.includes('html')) return 'html';
  if (head && head[0] === 0x50 && head[1] === 0x4B) return 'epub';
  return 'txt';
}

const DOC_V = 1;   // tăng khi đổi cách đọc EPUB, để bản cất cũ được đọc lại
// Ảnh trong sách chỉ lấy ra khi tới chương có ảnh
function epubPics(blob, types) {
  let zip = null;
  const got = new Map();
  return path => {
    if (!got.has(path)) got.set(path, (async () => {
      zip = zip || JSZip.loadAsync(blob);
      const f = zipFile(await zip, path);
      return f ? URL.createObjectURL(new Blob([await f.async('arraybuffer')], { type: types[path] || '' })) : null;
    })().catch(e => { console.error(e); return null; }));
    return got.get(path);
  };
}

async function loadBookData(rec, blob) {
  if (rec.format === 'pdf') {
    let stored = null;
    try { stored = JSON.parse(await (await DB.getFile(rec.id + '#pdf')).text()); } catch { /* chưa có -> đọc lại */ }
    if (!stored) {
      const data = await readPdf(blob, (i, n) => loading(true, `Đang đọc PDF… trang ${i}/${n}`));
      stored = { chapters: pdfToChapters(data, rec.title) };
      await DB.putFile(rec.id + '#pdf', new Blob([JSON.stringify(stored)], { type: 'application/json' }));
    }
    return pdfChaptersToBook(stored, rec);
  }
  if (rec.format === 'epub') {
    // Lần đầu mở thì giải nén cả sách rồi cất phần chữ; những lần sau mở gần như ngay
    let kept = null;
    try { kept = JSON.parse(await (await DB.getFile(rec.id + '#doc')).text()); } catch { /* chưa có */ }
    if (kept?.v !== DOC_V || !kept.chapters?.length) {
      const { title, author, chapters, toc, types } = await readEpub(blob, true);
      kept = { v: DOC_V, title, author, chapters, toc, types };
      if (chapters.length) DB.putFile(rec.id + '#doc', new Blob([JSON.stringify(kept)], { type: 'application/json' })).catch(() => { /* máy đầy: lần sau đọc lại từ file gốc */ });
    }
    return { ...kept, urls: [], pic: epubPics(blob, kept.types) };
  }
  const buf = await blob.arrayBuffer();
  const text = decodeText(buf);
  let chapters;
  if (rec.format === 'html') {
    const { html, len } = await sanitizeChapter(text, '', null);
    chapters = [{ title: rec.title, html, len }];
  } else chapters = textToChapters(text, rec.title);
  return { title: rec.title, author: rec.author, chapters, toc: chapters.map((c, i) => ({ title: c.title, ch: i, depth: 0, frag: '' })), urls: [] };
}

/* ---------------------------- Thêm sách ---------------------------- */
async function importBlob(blob, name) {
  const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
  const format = guessFormat(name || '', blob.type || '', head);
  const baseTitle = (name || 'Sách mới').replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
  let meta = { title: baseTitle, author: '', cover: null };
  const id = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  if (format === 'epub') meta = await readEpub(blob, false);
  else if (format === 'pdf') {
    const data = await readPdf(blob, (i, n) => loading(true, `Đang đọc PDF “${baseTitle}”… trang ${i}/${n}`));
    const chars = data.pages.reduce((s, ls) => s + ls.reduce((t, l) => t + l.text.length, 0), 0);
    if (chars < Math.max(300, data.numPages * 40)) {
      throw new Error('đây là PDF chụp/scan (mỗi trang là một tấm ảnh), bên trong không có chữ để đọc. Hãy tìm bản EPUB hoặc PDF có chữ của cuốn này.');
    }
    meta = { title: cleanPdfTitle(data.info.Title) || baseTitle, author: String(data.info.Author || '').trim(), cover: data.cover };
    const stored = { chapters: pdfToChapters(data, meta.title) };
    await DB.putFile(id + '#pdf', new Blob([JSON.stringify(stored)], { type: 'application/json' }));
  } else if (format === 'html') {
    const t = decodeText(await blob.slice(0, 20000).arrayBuffer()).match(/<title[^>]*>([^<]+)/i);
    if (t) meta.title = t[1].trim();
  }
  const file = blob.type ? blob : new Blob([blob], { type: format === 'epub' ? 'application/epub+zip' : 'text/plain' });
  try {
    await DB.putFile(id, file);
    await DB.putBook({ id, title: meta.title, author: meta.author, cover: meta.cover, format, addedAt: Date.now(), lastRead: 0, progress: null });
  } catch (e) {
    // không để lại nửa cuốn chiếm chỗ
    await DB.delFile(id).catch(() => {});
    await DB.delFile(id + '#pdf').catch(() => {});
    throw e;
  }
  return meta.title;
}

async function importFiles(files) {
  if (!files.length) return;
  loading(true, 'Đang thêm sách vào tủ…');
  let ok = 0, last = '';
  for (const f of files) {
    try { last = await importBlob(f, f.name); ok++; }
    catch (e) { console.error(e); toast(`Không đọc được “${f.name}”: ${niceErr(e)}`, 7000); await sleep(1500); }
  }
  loading(false);
  if (ok) toast(ok === 1 ? `Đã thêm “${last}”` : `Đã thêm ${ok} cuốn sách`);
  await refreshLibrary();
}

async function importUrl(url) {
  if (!/^https?:\/\//i.test(url)) { toast('Link phải bắt đầu bằng http:// hoặc https://'); return; }
  loading(true, 'Đang tải sách về máy…');
  try {
    const res = await fetch(NATIVE ? '/__proxy?url=' + encodeURIComponent(url) : url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const blob = await res.blob();
    let name = decodeURIComponent(new URL(res.url || url).pathname.split('/').pop() || 'sach');
    const cd = res.headers.get('content-disposition') || '';
    const m = cd.match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i);
    if (m) { try { name = decodeURIComponent(m[1]); } catch { name = m[1]; } }
    if (res.headers.get('x-name')) name = decodeURIComponent(res.headers.get('x-name'));
    if (blob.type.includes('html') && !/\.x?html?$/i.test(name)) {
      loading(false);
      toast('Link này là một trang web chứ không phải file sách. Hãy dùng link tải trực tiếp (.epub / .txt).', 4500);
      return;
    }
    loading(false);
    await importFiles([new File([blob], name, { type: blob.type })]);
    closeSheet();
  } catch (e) {
    console.error(e);
    loading(false);
    toast(NATIVE ? 'Không tải được link này. Hãy kiểm tra mạng hoặc dùng link tải trực tiếp (.epub / .txt).' : 'Trang này không cho tải trực tiếp. Hãy mở link bằng Chrome để tải file, rồi chọn file đó trong “Chọn file trong máy”.', 6000);
  }
}

// File được chia sẻ từ app khác (Android: Chia sẻ → Trang Sách)
async function importShared() {
  if (NATIVE) {
    let list = [];
    try { list = JSON.parse(NATIVE.takeShared() || '[]'); } catch { /* */ }
    const files = [];
    for (const it of list) {
      if (it.link) { await importUrl(it.link); continue; }
      try {
        const res = await fetch(it.url);
        if (res.ok) files.push(new File([await res.blob()], it.name, { type: res.headers.get('content-type') || '' }));
      } catch (e) { console.error(e); }
    }
    if (files.length) await importFiles(files);
    return;
  }
  const params = new URLSearchParams(location.search);
  if (!params.has('shared') || !('caches' in window)) return;
  history.replaceState(null, '', location.pathname);
  try {
    const cache = await caches.open('tstm-shared');
    const files = [];
    for (const req of await cache.keys()) {
      const res = await cache.match(req);
      const name = decodeURIComponent(res.headers.get('x-name') || 'sach');
      files.push(new File([await res.blob()], name, { type: res.headers.get('content-type') || '' }));
      await cache.delete(req);
    }
    await importFiles(files);
  } catch (e) { console.error(e); }
}

window.__onShared = () => importShared();

/* ---------------------------- Tủ sách ---------------------------- */
const foldVN = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
let searchTimer = 0;
$('#searchInput').addEventListener('input', () => {
  $('#searchClear').hidden = !$('#searchInput').value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(refreshLibrary, 150);
});
$('#searchInput').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
$('#searchClear').onclick = () => { $('#searchInput').value = ''; $('#searchClear').hidden = true; refreshLibrary(); };
let coverUrls = [];
const PALETTE = [['#7a3b2e', '#4a1f17'], ['#2f4f4f', '#173030'], ['#3d4a7a', '#1e2747'], ['#6b4f2a', '#3d2b13'], ['#5a2d52', '#331630'], ['#2e5a3d', '#16331f'], ['#8a5a1e', '#4f300b']];
function coverEl(b) {
  const d = document.createElement('div');
  d.className = 'cover';
  if (b.cover) {
    const img = new Image();
    img.src = URL.createObjectURL(b.cover);
    img.alt = '';
    coverUrls.push(img.src);
    d.append(img);
  } else {
    let h = 0;
    for (const c of b.title) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const [c1, c2] = PALETTE[h % PALETTE.length];
    d.innerHTML = `<div class="gen-cover" style="background:linear-gradient(160deg,${c1},${c2})"><span class="gt">${esc(b.title)}</span><span class="ga">${esc(b.author || '')}</span></div>`;
  }
  return d;
}
const pctOf = b => Math.floor((b.progress?.pct || 0) * 100 + 1e-6);

async function refreshLibrary() {
  coverUrls.forEach(u => URL.revokeObjectURL(u));
  coverUrls = [];
  const all = (await DB.allBooks()).sort((a, b) => (b.lastRead || b.addedAt) - (a.lastRead || a.addedAt));
  $('#empty').hidden = all.length > 0;
  Backup.remind(all);
  Dem.ve(all.length);
  cauHomNay();
  $('#searchBox').hidden = all.length < 1;
  // tìm không cần gõ dấu: "anne toc do" vẫn ra "Anne Tóc Đỏ"
  const q = foldVN($('#searchInput').value.trim());
  const books = q ? all.filter(b => q.split(/\s+/).every(w => foldVN(`${b.title} ${b.author || ''}`).includes(w))) : all;
  $('#noResult').hidden = !(q && !books.length);
  $('#noResult').textContent = `Không tìm thấy sách nào khớp với “${$('#searchInput').value.trim()}”`;
  $('#libCount').textContent = all.length ? (q ? `${books.length} / ${all.length} cuốn sách` : `${all.length} cuốn sách`) : 'Chưa có sách';

  const cont = $('#continue');
  cont.innerHTML = '';
  const last = !q && books.find(b => b.lastRead && pctOf(b) < 100);
  if (last) {
    const btn = document.createElement('div');
    btn.className = 'continue';
    const info = document.createElement('button');
    info.className = 'c-info';
    info.innerHTML = `<span class="c-chu"><span class="c-label">Đang đọc dở</span><b class="c-title">${esc(last.title)}</b><span class="c-sub">${esc(last.progress?.chTitle || last.author || '')} · ${pctOf(last)}%</span><span class="prog"><i style="width:${pctOf(last)}%"></i></span></span>`;
    info.prepend(coverEl(last));
    info.onclick = () => openBook(last.id);
    const go = document.createElement('button');
    go.className = 'c-play';
    go.setAttribute('aria-label', 'Nghe tiếp ' + last.title);
    go.innerHTML = '<svg viewBox="0 0 24 24"><path d="M8 5l11 7-11 7z"/></svg>';
    go.onclick = () => ngheTiep(last.id);
    btn.append(info, go);
    cont.append(btn);
  }

  const shelf = $('#shelf');
  shelf.innerHTML = '';
  for (const b of books) {
    const el = document.createElement('div');
    el.className = 'book';
    const cv = coverEl(b);
    if (!b.lastRead) cv.insertAdjacentHTML('beforeend', '<span class="badge-new">Mới</span>');
    el.append(cv);
    el.insertAdjacentHTML('beforeend', `<div class="t">${esc(b.title)}</div><div class="a">${esc(b.author || (b.lastRead ? pctOf(b) + '% đã đọc' : 'Chưa đọc'))}</div><div class="prog"><i style="width:${pctOf(b)}%"></i></div>`);
    const more = document.createElement('button');
    more.className = 'more-btn';
    more.setAttribute('aria-label', 'Tuỳ chọn');
    more.textContent = '⋯';
    more.onclick = e => { e.stopPropagation(); bookMenu(b); };
    el.append(more);
    el.onclick = () => openBook(b.id);
    shelf.append(el);
  }
}

function bookMenu(b) {
  $('#sbTitle').textContent = b.title;
  $('#sbMeta').textContent = [b.author, b.format.toUpperCase(), b.lastRead ? `${pctOf(b)}% đã đọc` : 'Chưa đọc'].filter(Boolean).join(' · ');
  $('#sbRead').onclick = () => { closeSheet(); setTimeout(() => openBook(b.id), 260); };
  $('#sbAudio').hidden = true;
  bookAudioMetas(b.id).then(ms => {
    if (!ms.length) return;
    const size = ms.reduce((s, m) => s + (m.size || 0), 0);
    $('#sbAudio').hidden = false;
    $('#sbAudioSize').textContent = `${fmtMB(size)} âm thanh giọng AI · chép ra thư mục Download để giữ lâu dài`;
    $('#sbAudio').onclick = () => exportAudiobook(b.id, b.title);
  }).catch(() => {});
  $('#sbDelete').onclick = async () => {
    if (!confirm(`Xoá “${b.title}” khỏi tủ sách?`)) return;
    const ms = await bookAudioMetas(b.id).catch(() => []);
    if (ms.length) {
      const size = ms.reduce((s, m) => s + (m.size || 0), 0);
      const del = confirm(`Sách này có ${fmtMB(size)} âm thanh đã tạo.\n\nBấm OK để XOÁ luôn âm thanh.\nBấm Huỷ để GIỮ LẠI — sau này thêm lại đúng file sách này thì nghe lại không tốn lượt.`);
      if (del) await deleteBookAudio(b.id);
    }
    if (R.rec?.id === b.id) dongHan();
    Vuon.nhan(b);
    await DB.delBook(b.id);
    await DB.delFile(b.id);
    await DB.delFile(b.id + '#doc').catch(() => {});
    for (const g of await DB.allNotes()) if (g.loai === 'dau' && g.book === b.id) await DB.delNote(g.id);   // câu hay thì giữ lại
    await DB.delFile(b.id + '#pdf').catch(() => {});
    closeSheet();
    toast('Đã xoá sách');
    refreshLibrary();
  };
  openSheet('#sheetBook');
}

/* ---------------------------- Điều hướng (nút Back Android) ---------------------------- */
const navStack = [];
function pushNav(onBack) { navStack.push(onBack); history.pushState({ depth: navStack.length }, ''); }
window.addEventListener('popstate', () => { const fn = navStack.pop(); if (fn) fn(); });

let openSheetEl = null;
function openSheet(sel) {
  const el = $(sel);
  if (openSheetEl) { openSheetEl.classList.remove('open'); navStack[navStack.length - 1] = closeSheetNow; }
  else pushNav(closeSheetNow);
  openSheetEl = el;
  $('#scrim').classList.add('on');
  el.classList.add('open');
  el.scrollTop = 0;
}
function closeSheetNow() {
  if (!openSheetEl) return;
  openSheetEl.classList.remove('open');
  openSheetEl = null;
  $('#scrim').classList.remove('on');
}
function closeSheet() { if (openSheetEl) history.back(); }
// Lùi một bước (đóng bảng / màn nghe) xong hẳn rồi mới làm tiếp
function luiRoi(fn) { const h = () => { window.removeEventListener('popstate', h); setTimeout(fn, 30); }; window.addEventListener('popstate', h); history.back(); }

/* ---------------------------- Màn đọc ---------------------------- */
const R = { ver: 0, rec: null, book: null, ch: 0, page: 0, pages: 1, renderedCh: -1, step: 1, W: 0, H: 0, busy: false, cum: [], total: 1 };
const readerEl = $('#reader');
const stage = $('#stage');
const pageEl = $('#page');
const contentEl = $('.content', pageEl);

function applySettings() {
  const st = readerEl.style;
  st.setProperty('--fs', S.fontSize + 'px');
  st.setProperty('--lh', S.lineHeight);
  st.setProperty('--font', FONTS[S.font] || FONTS.Literata);
  st.setProperty('--margin', S.margin + 'px');
  st.setProperty('--align', S.align);
  readerEl.dataset.theme = S.theme;
  toMau();
  // cập nhật bảng giao diện
  $('#fsOut').textContent = S.fontSize;
  for (const seg of $$('#sheetStyle .seg')) for (const b of seg.children) b.classList.toggle('on', String(S[seg.dataset.key]) === b.dataset.v);
  for (const b of $('#themeSw').children) b.classList.toggle('on', b.dataset.v === S.theme);
}

function layout() {
  const vp = $('.viewport', pageEl);
  R.W = vp.clientWidth;
  R.H = vp.clientHeight;
  const gap = Number(S.margin) * 2;
  R.step = R.W + gap;
  R.ver++;
  Object.assign(contentEl.style, { width: R.W + 'px', height: R.H + 'px', columnWidth: R.W + 'px', columnGap: gap + 'px' });
  readerEl.style.setProperty('--pageh', (R.H - 8) + 'px');
}

function countPages() {
  return Math.max(1, Math.round((contentEl.scrollWidth + (R.step - R.W)) / R.step));
}

let imgTimer = 0;
function renderChapter(ch) {
  const c = R.book.chapters[ch];
  contentEl.innerHTML = c.html;
  const firstP = [...contentEl.querySelectorAll('p')].find(p => p.textContent.trim().length > 40);
  if (firstP && /^[\p{L}"“'‘]/u.test(firstP.textContent.trim())) firstP.classList.add('first');
  R.renderedCh = ch;
  R.ver++;
  R.pages = countPages();
  const book = R.book;
  for (const img of contentEl.querySelectorAll('img, [data-anh]')) {
    img.addEventListener('load', () => {
      clearTimeout(imgTimer);
      // ảnh hiện ra làm số trang đổi: giữ nguyên chỗ đang đọc theo tỉ lệ
      const again = () => {
        if (R.book !== book || R.renderedCh !== ch) return;
        if (R.busy) { imgTimer = setTimeout(again, 200); return; }
        const n = countPages();
        if (n === R.pages) return;
        const frac = R.page / R.pages;
        R.ver++; R.pages = n;
        show(ch, { frac });
        if (TTS.unitsCh === ch) TTS.trangLai();
        spareSoon();
      };
      imgTimer = setTimeout(again, 120);
    }, { once: true });
    const path = img.getAttribute('data-anh');
    if (path) book.pic?.(path).then(u => {
      if (!u) { img.remove(); return; }
      if (img.localName === 'img') img.src = u;
      else { img.setAttribute('href', u); img.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', u); }
      if (!book.urls.includes(u)) book.urls.push(u);
    });
  }
  spareSoon();
}

// Bản sao trang đang đọc, làm sẵn lúc rảnh. Lật trang chỉ còn việc trượt hai lớp nên không khựng, kể cả chương rất dài.
let spare = null, spareTimer = 0;
function dropSpare() { spare?.el.remove(); spare = null; }
function spareSoon() {
  clearTimeout(spareTimer);
  spareTimer = setTimeout(() => {
    if (!R.book || khuat() || S.anim === 'none') return;
    if (R.busy || ptr) { spareSoon(); return; }
    if (spare && spare.ver === R.ver) { matchSpare(spare.el); return; }
    dropSpare();
    spare = { el: copyPage(), ver: R.ver };
    spare.el.classList.add('cho');
    stage.prepend(spare.el);
  }, 350);
}
function copyPage() {
  const el = pageEl.cloneNode(true);
  el.removeAttribute('id');
  el.setAttribute('aria-hidden', 'true');
  return el;
}
function matchSpare(el) {
  $('.content', el).style.transform = contentEl.style.transform;
  for (const c of ['.page-head', '.pf-left', '.pf-right']) $(c, el).textContent = $(c, pageEl).textContent;
}
function ghostPage() {
  if (!spare || spare.ver !== R.ver) { dropSpare(); const el = copyPage(); stage.prepend(el); return el; }
  const el = spare.el;
  spare = null;
  el.classList.remove('cho');
  matchSpare(el);   // không nhấc ra gắn lại: dời chỗ trong trang là máy phải dàn chữ lại từ đầu
  return el;
}

// page: số trang, 'last', hoặc {frac} / {anchor}
function show(ch, page) {
  if (ch !== R.renderedCh) renderChapter(ch);
  if (page === 'last') page = R.pages - 1;
  else if (page && typeof page === 'object') {
    if (page.anchor) {
      const el = contentEl.querySelector('#' + CSS.escape(page.anchor)) || contentEl.querySelector(`[name="${CSS.escape(page.anchor)}"]`);
      contentEl.style.transform = 'none';
      page = el ? pageOfRect(el.getBoundingClientRect()) : 0;
    } else page = Math.floor((page.frac || 0) * R.pages + 0.001);
  }
  R.ch = ch;
  R.page = clamp(page | 0, 0, R.pages - 1);
  contentEl.style.transform = `translateX(${-R.page * R.step}px)`;
  updateChrome();
  saveProgressSoon();
  spareSoon();
}

function pageOfRect(r) {
  const cr = contentEl.getBoundingClientRect();
  return Math.floor((r.left - cr.left + 2) / R.step);
}

function bookPct() {
  const c = R.book.chapters[R.ch];
  return (R.cum[R.ch] + c.weight * (R.pages > 1 ? R.page / (R.pages - 1) : 1)) / R.total;
}

function updateChrome() {
  const c = R.book.chapters[R.ch];
  $('.page-head', pageEl).textContent = c.title || R.book.title;
  const pct = bookPct();
  $('.pf-left', pageEl).textContent = `${R.page + 1} / ${R.pages}`;
  $('.pf-right', pageEl).textContent = `${Math.floor(pct * 100)}%`;
  $('#rChapter').textContent = c.title;
  $('#rPct').textContent = `Trang ${R.page + 1}/${R.pages} · ${Math.floor(pct * 100)}%`;
  if (!sliderDragging) $('#slider').value = Math.round(pct * 1000);
}

let saveTimer = 0;
function saveProgressSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(saveProgress, 700); }
function saveProgress() {
  clearTimeout(saveTimer);
  if (!R.rec) return;
  R.rec.progress = { ch: R.ch, frac: R.pages > 0 ? R.page / R.pages : 0, pct: bookPct(), chTitle: R.book.chapters[R.ch].title };
  R.rec.lastRead = Date.now();
  if (R.rec.progress.pct > 0.995 && !R.rec.doneAt) R.rec.doneAt = Date.now();
  // ghi thêm một bản nhỏ, giữ được chỗ đọc cả khi kho đầy hoặc app bị tắt ngang
  try { localStorage.setItem('tstm-spot', JSON.stringify({ id: R.rec.id, at: R.rec.lastRead, progress: R.rec.progress })); } catch { /* */ }
  DB.putBook(R.rec).catch(console.error);
}

async function fontsReady() {
  try { await document.fonts.load(`${S.fontSize}px "${S.font}"`); await document.fonts.ready; } catch { /* dùng phông dự phòng */ }
}

let libTop = 0;
async function openBook(id) {
  if (R.rec?.id === id && readerEl.classList.contains('nen')) { hienLai(); return true; }   // vẫn đang nghe cuốn này
  const rec = await DB.getBook(id);
  if (!rec) return;
  if (R.rec) dongHan();
  try {
    const p = JSON.parse(localStorage.getItem('tstm-spot'));
    if (p?.id === id && p.at > (rec.lastRead || 0)) { rec.progress = p.progress; rec.lastRead = p.at; }
  } catch { /* */ }
  loading(true);
  let book;
  try {
    book = await loadBookData(rec, await DB.getFile(id));
    if (!book.chapters.length) throw new Error('sách không có nội dung');
  } catch (e) {
    console.error(e);
    loading(false);
    toast('Không mở được sách: ' + e.message, 4000);
    return;
  }
  R.rec = rec;
  R.book = book;
  let acc = 0;
  R.cum = book.chapters.map(c => { c.weight = Math.max(c.len, 300); const v = acc; acc += c.weight; return v; });
  R.total = acc;
  $('#rTitle').textContent = book.title;
  $('#rAuthor').textContent = book.author || '';

  libTop = scrollY;
  $('#library').hidden = true;
  readerEl.classList.remove('nen');
  readerEl.hidden = false;
  applySettings();
  pushNav(closeReaderNow);
  await fontsReady();
  layout();
  R.renderedCh = -1;
  const p = rec.progress || { ch: 0, frac: 0 };
  show(clamp(p.ch, 0, book.chapters.length - 1), { frac: p.frac });
  loading(false);
  setUI(false);
  if (!rec.progress) {
    let seen = false;
    try { seen = localStorage.getItem('tstm-hint') === '1'; localStorage.setItem('tstm-hint', '1'); } catch { /* */ }
    if (!seen) toast('Vuốt hoặc chạm mép phải để lật trang · chạm giữa để mở menu', 4200);
  }
  saveProgress();
  return true;
}

// Về tủ sách. Đang nghe thì giữ sách mở ngầm (chỉ ẩn đi) để tiếng không ngắt.
function closeReaderNow() {
  closeSheetNow();
  readerEl.classList.remove('ui');
  const nghe = TTS.dangNghe();
  if (nghe) { saveProgress(); readerEl.classList.add('nen'); }
  $('#library').hidden = false;
  if (!nghe) dongHan();
  toMau();
  TTS.updateMini();
  refreshLibrary();
  scrollTo(0, libTop);
}
function hienLai() {
  libTop = scrollY;
  $('#library').hidden = true;
  readerEl.classList.remove('nen');
  applySettings();
  pushNav(closeReaderNow);
  TTS.updateMini();
}
// Đóng hẳn cuốn sách
function dongHan() {
  if (!R.rec) return;
  TTS.stop();
  saveProgress();
  dropSpare();
  readerEl.classList.remove('nen');
  readerEl.hidden = true;
  (R.book?.urls || []).forEach(u => URL.revokeObjectURL(u));
  contentEl.innerHTML = '';
  R.book = null;
  R.rec = null;
  R.renderedCh = -1;
  TTS.updateMini();
}

async function relayout() {
  if (!R.book) return;
  const frac = R.pages > 0 ? R.page / R.pages : 0;
  await fontsReady();
  layout();
  R.renderedCh = -1;
  show(R.ch, { frac });
  if (TTS.playing) TTS.restartFromPage();
}

function setUI(on) { readerEl.classList.toggle('ui', on); TTS.updateMini(); }

/* ---------------------------- Lật trang ---------------------------- */
function neighbor(dir) {
  const n = R.book.chapters.length;
  if (dir > 0) {
    if (R.page < R.pages - 1) return [R.ch, R.page + 1];
    if (R.ch < n - 1) return [R.ch + 1, 0];
  } else {
    if (R.page > 0) return [R.ch, R.page - 1];
    if (R.ch > 0) return [R.ch - 1, 'last'];
  }
  return null;
}

// Trang chữ đang không nhìn thấy (tắt màn hình, về tủ sách, mở màn nghe): khỏi chạy hiệu ứng
const khuat = () => document.hidden || readerEl.classList.contains('nen') || !$('#player').hidden;

// Bắt đầu một lần lật: chụp lại trang cũ, hiện trang mới bên dưới.
function beginTurn(dir) {
  const target = neighbor(dir);
  if (!target) { toast(dir > 0 ? 'Bạn đã đọc đến trang cuối 🎉' : 'Đây là trang đầu tiên'); return null; }
  const from = [R.ch, R.page];
  // màn hình tắt thì hiệu ứng lật không chạy được, hiện trang mới luôn
  if (S.anim === 'none' || khuat()) { show(...target); return 'instant'; }
  const ghost = ghostPage(), ver = R.ver;
  show(...target);
  const t = { dir, ghost, ver, from, mover: dir > 0 ? ghost : pageEl, p: 0 };
  ghost.style.zIndex = dir > 0 ? 3 : 1;
  pageEl.style.zIndex = 2;
  t.mover.classList.add(S.anim === 'flip' ? 'turning' : 'sliding');
  setTurn(t, 0, 0);
  return t;
}

function setTurn(t, p, dur) {
  t.p = p;
  const el = t.mover;
  const shade = $('.shade', el);
  const ease = 'cubic-bezier(.25,.7,.3,1)';
  el.style.transition = dur ? `transform ${dur}ms ${ease}` : 'none';
  shade.style.transition = dur ? `opacity ${dur}ms ${ease}` : 'none';
  const k = t.dir > 0 ? p : 1 - p; // mức trang đang bị lật đi
  if (S.anim === 'flip') {
    el.style.transform = `rotateY(${-180 * k}deg)`;
    shade.style.opacity = Math.sin(Math.min(k, 0.5) * Math.PI) * 0.9;
  } else {
    el.style.transform = `translateX(${-100 * k}%)`;
    shade.style.opacity = 0;
  }
}

function finishTurn(t, commit, onDone) {
  R.busy = true;
  const remaining = commit ? 1 - t.p : t.p;
  const dur = Math.round(180 + 420 * remaining);
  void t.mover.offsetWidth;
  setTurn(t, commit ? 1 : 0, dur);
  setTimeout(() => {
    if (!commit) show(...t.from);
    // giữ lại bản sao để lần lật sau dùng ngay
    if (t.ver === R.ver && !spare) {
      t.ghost.className = 'page cho';
      t.ghost.style.transform = t.ghost.style.transition = t.ghost.style.zIndex = '';
      const g = $('.shade', t.ghost);
      g.style.opacity = g.style.transition = '';
      spare = { el: t.ghost, ver: R.ver };
    } else t.ghost.remove();
    spareSoon();
    pageEl.classList.remove('turning', 'sliding');
    pageEl.style.transform = pageEl.style.transition = pageEl.style.zIndex = '';
    const sh = $('.shade', pageEl);
    sh.style.opacity = sh.style.transition = '';
    R.busy = false;
    if (onDone) onDone(commit);
  }, dur + 30);
}

function turnPage(dir, fromTts = false) {
  if (R.busy) return;
  const t = beginTurn(dir);
  if (!t) return;
  if (!fromTts) Dem.lat();
  const after = commit => { if (commit && !fromTts && TTS.playing) TTS.restartFromPage(); };
  if (t === 'instant') { after(true); return; }
  requestAnimationFrame(() => finishTurn(t, true, after));
}

// Cử chỉ: kéo ngón tay để lật trang theo tay, chạm mép để lật nhanh
let ptr = null;
stage.addEventListener('pointerdown', e => {
  if (R.busy || !e.isPrimary) return;
  ptr = { x: e.clientX, y: e.clientY, t: performance.now(), turn: null, failed: false, moved: false, lastX: e.clientX, lastT: performance.now(), vx: 0 };
});
stage.addEventListener('pointermove', e => {
  if (!ptr || !e.isPrimary) return;
  const dx = e.clientX - ptr.x, dy = e.clientY - ptr.y;
  if (Math.abs(dx) > 8 || Math.abs(dy) > 8) ptr.moved = true;
  const now = performance.now();
  ptr.vx = (e.clientX - ptr.lastX) / Math.max(1, now - ptr.lastT);
  ptr.lastX = e.clientX; ptr.lastT = now;
  if (!ptr.turn && !ptr.failed && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.2) {
    if (readerEl.classList.contains('ui')) setUI(false);
    const t = beginTurn(dx < 0 ? 1 : -1);
    if (!t || t === 'instant') { ptr.failed = true; if (t === 'instant' && TTS.playing) TTS.restartFromPage(); return; }
    ptr.turn = t;
    try { stage.setPointerCapture(e.pointerId); } catch { /* */ }
  }
  if (ptr.turn) {
    const w = stage.clientWidth;
    const p = clamp(ptr.turn.dir > 0 ? -dx / (w * 0.85) : dx / (w * 0.85), 0, 1);
    setTurn(ptr.turn, p, 0);
  }
});
function endPointer(e, cancelled) {
  if (!ptr) return;
  const p = ptr;
  ptr = null;
  if (p.turn) {
    const fast = p.turn.dir > 0 ? p.vx < -0.35 : p.vx > 0.35;
    const back = p.turn.dir > 0 ? p.vx > 0.35 : p.vx < -0.35;
    const commit = !cancelled && !back && (p.turn.p > 0.28 || fast);
    if (commit) Dem.lat();
    finishTurn(p.turn, commit, c => { if (c && TTS.playing) TTS.restartFromPage(); });
    return;
  }
  if (cancelled || p.moved || p.failed) return;
  // chạm
  const link = e.target.closest && e.target.closest('a');
  if (link && !readerEl.classList.contains('ui')) { if (followLink(link)) return; }
  if (readerEl.classList.contains('ui')) { setUI(false); return; }
  const x = e.clientX / stage.clientWidth;
  if (x < 0.3) turnPage(-1);
  else if (x > 0.7) turnPage(1);
  else setUI(true);
}
stage.addEventListener('pointerup', e => endPointer(e, false));
stage.addEventListener('pointercancel', e => endPointer(e, true));
stage.addEventListener('contextmenu', e => e.preventDefault());

function followLink(a) {
  if (a.target === '_blank' && a.href) { window.open(a.href, '_blank', 'noopener'); return true; }
  const link = a.getAttribute('data-link');
  if (link == null) return false;
  const [path, frag] = link.split('#');
  const ch = path ? R.book.chapters.findIndex(c => c.href === path) : R.ch;
  if (ch < 0) return false;
  show(ch, frag ? { anchor: frag } : 0);
  return true;
}

document.addEventListener('keydown', e => {
  if (readerEl.hidden || openSheetEl || khuat()) return;
  if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); turnPage(1); }
  if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); turnPage(-1); }
});

let resizeTimer = 0;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (!R.busy) relayout(); }, 200); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveProgress();
  else if (TTS.playing) TTS.lockScreen();
});

/* ---------------------------- Thanh công cụ ---------------------------- */
$('#btnBack').onclick = () => history.back();
let sliderDragging = false;
$('#slider').addEventListener('input', e => {
  sliderDragging = true;
  const target = e.target.value / 1000 * R.total;
  let ch = R.cum.findIndex((c, i) => target < c + R.book.chapters[i].weight);
  if (ch < 0) ch = R.book.chapters.length - 1;
  $('#rChapter').textContent = R.book.chapters[ch].title;
  $('#rPct').textContent = `${Math.round(e.target.value / 10)}%`;
});
$('#slider').addEventListener('change', e => {
  sliderDragging = false;
  const target = e.target.value / 1000 * R.total;
  let ch = R.cum.findIndex((c, i) => target < c + R.book.chapters[i].weight);
  if (ch < 0) ch = R.book.chapters.length - 1;
  show(ch, { frac: (target - R.cum[ch]) / R.book.chapters[ch].weight });
  if (TTS.playing) TTS.restartFromPage();
});

$('#btnToc').onclick = () => {
  const list = $('#tocList');
  list.innerHTML = '';
  let curEl = null;
  R.book.toc.forEach((t, i) => {
    const b = document.createElement('button');
    b.className = 'toc-item';
    b.style.paddingLeft = (4 + t.depth * 18) + 'px';
    b.textContent = t.title;
    const next = R.book.toc[i + 1];
    if (t.ch === R.ch && (!curEl || !next || next.ch !== R.ch)) { curEl?.classList.remove('cur'); b.classList.add('cur'); curEl = b; }
    b.onclick = () => {
      closeSheet();
      setUI(false);
      show(t.ch, t.frag ? { anchor: t.frag } : 0);
      if (TTS.playing) TTS.restartFromPage();
    };
    list.append(b);
  });
  openSheet('#sheetToc');
  if (curEl) setTimeout(() => curEl.scrollIntoView({ block: 'center' }), 50);
};

$('#btnStyle').onclick = () => { applySettings(); openSheet('#sheetStyle'); };
for (const b of $$('.stepper button')) b.onclick = () => {
  S.fontSize = clamp(S.fontSize + Number(b.dataset.step), 13, 34);
  saveSettings(); applySettings(); relayout();
};
for (const seg of $$('#sheetStyle .seg')) seg.onclick = e => {
  const b = e.target.closest('button');
  if (!b) return;
  S[seg.dataset.key] = b.dataset.v;
  saveSettings(); applySettings();
  if (seg.dataset.key !== 'anim') relayout();
};
$('#themeSw').onclick = e => {
  const b = e.target.closest('button');
  if (!b) return;
  S.theme = b.dataset.v;
  saveSettings(); applySettings();
};

// ảnh bìa nhỏ cho thanh thông báo
let coverCache = { id: null, url: '' };
async function coverDataUrl() {
  if (!R.rec) return '';
  if (coverCache.id === R.rec.id) return coverCache.url;
  let url = '';
  try {
    if (R.rec.cover) {
      const img = await createImageBitmap(R.rec.cover);
      const k = Math.min(1, 320 / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      url = cv.toDataURL('image/jpeg', 0.85);
    }
  } catch { /* không có bìa */ }
  coverCache = { id: R.rec.id, url };
  return url;
}

function chunkSentence(str, offset) {
  // câu quá dài -> cắt ở dấu phẩy để giọng đọc không bị ngắt giữa chừng
  if (str.length <= 220) return [{ text: str, start: offset }];
  const out = [];
  let start = 0;
  while (start < str.length) {
    let end = Math.min(str.length, start + 200);
    if (end < str.length) {
      const cut = Math.max(str.lastIndexOf(',', end), str.lastIndexOf(';', end), str.lastIndexOf(':', end));
      const sp = str.lastIndexOf(' ', end);
      end = cut > start + 60 ? cut + 1 : sp > start + 60 ? sp + 1 : end;
    }
    out.push({ text: str.slice(start, end), start: offset + start });
    start = end;
  }
  return out;
}

async function sha256(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

const fmtMB = b => b >= 1048576 ? `${(b / 1048576).toFixed(b >= 10485760 ? 0 : 1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;

async function bookAudioMetas(bookId) {
  return (await DB.allAudioMeta()).filter(m => m.book === bookId);
}

async function deleteBookAudio(bookId) {
  for (const m of await bookAudioMetas(bookId)) { await DB.delAudio(m.key); await DB.delAudioMeta(m.key); }
}

/* ---------- Lưu sách nói ra máy: mỗi chương 1 file trong Download/Trang Sách/<tên sách>/ ---------- */
const safeName = s => String(s || '').replace(/[\\/:*?"<>|\n\r\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Sach';

async function exportAudiobook(bookId, title) {
  let metas = (await bookAudioMetas(bookId)).filter(m => m.s != null && m.ch != null);
  if (!metas.length) { toast('Sách này chưa có phần nào nghe bằng giọng AI'); return; }
  // ưu tiên đúng giọng đang dùng nhiều nhất cho sách này
  const count = {};
  for (const m of metas) count[m.v] = (count[m.v] || 0) + (m.e - m.s);
  const mainV = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
  const byCh = new Map();
  for (const m of metas) { if (!byCh.has(m.ch)) byCh.set(m.ch, []); byCh.get(m.ch).push(m); }
  const chs = [...byCh.keys()].sort((a, b) => a - b);
  const folder = `Trang Sách/${safeName(title)}`;
  let saved = 0, gaps = 0;
  try {
    for (let n = 0; n < chs.length; n++) {
      const ch = chs[n];
      loading(true, `Đang lưu sách nói… chương ${n + 1}/${chs.length}`);
      const list = byCh.get(ch).sort((a, b) => (a.v === mainV ? 0 : 1) - (b.v === mainV ? 0 : 1));
      // nối các đoạn theo thứ tự, không trùng lặp
      const order = [];
      let p = Math.min(...list.map(m => m.s));
      while (true) {
        const here = list.filter(m => m.s === p);
        let pick = here.sort((a, b) => b.e - a.e)[0];
        if (!pick) {
          const later = list.filter(m => m.s > p).sort((a, b) => a.s - b.s)[0];
          if (!later) break;
          gaps++; pick = later;
        }
        order.push(pick);
        p = pick.e;
      }
      if (p > 0 && list.some(m => m.s === 0) === false) gaps++;
      const blobs = (await Promise.all(order.map(m => DB.getAudio(m.key)))).filter(Boolean);
      if (!blobs.length) continue;
      const types = new Set(blobs.map(b => b.type));
      const base = `${String(ch + 1).padStart(2, '0')} - ${safeName(order[0].chTitle || 'Chương ' + (ch + 1))}`;
      if (types.size === 1 && types.has('audio/ogg')) {
        const merged = concatOgg(await Promise.all(blobs.map(b => b.arrayBuffer())));
        await saveToDownloads(folder, base + '.ogg', 'audio/ogg', new Blob([merged], { type: 'audio/ogg' }));
      } else if (types.size === 1 && types.has('audio/mpeg')) {
        await saveToDownloads(folder, base + '.mp3', 'audio/mpeg', new Blob(blobs, { type: 'audio/mpeg' }));
      } else {
        for (let k = 0; k < blobs.length; k++) {
          const ext = blobs[k].type.includes('ogg') ? 'ogg' : blobs[k].type.includes('mpeg') ? 'mp3' : 'wav';
          await saveToDownloads(folder, `${base} (phần ${k + 1}).${ext}`, blobs[k].type || 'audio/wav', blobs[k]);
        }
      }
      saved++;
    }
    loading(false);
    toast(`Đã lưu ${saved} chương vào ${NATIVE ? 'Download/' + folder : 'mục Tải xuống'}` + (gaps ? ' (có vài đoạn chưa nghe nên chưa có âm thanh)' : ''), 6000);
  } catch (e) {
    console.error(e);
    loading(false);
    toast('Không lưu được: ' + e.message, 5000);
  }
}

async function saveToDownloads(folder, name, mime, blob) {
  if (NATIVE && NATIVE.fileBegin) {
    const id = NATIVE.fileBegin(folder, name, mime);
    if (!id) throw new Error('không tạo được file trong thư mục Download');
    const STEP = 393216; // 384 KB mỗi lần gửi
    for (let o = 0; o < blob.size; o += STEP) {
      const b64 = await new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result).split(',')[1] || '');
        r.onerror = () => rej(r.error);
        r.readAsDataURL(blob.slice(o, o + STEP));
      });
      if (!NATIVE.fileAppend(id, b64)) throw new Error('lỗi khi ghi file');
    }
    if (!NATIVE.fileEnd(id)) throw new Error('lỗi khi hoàn tất file');
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 60000);
}

// Nối nhiều file Ogg Opus thành một file liền mạch (một luồng duy nhất)
const OGG_CRC = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) { let r = i << 24; for (let j = 0; j < 8; j++) r = (r & 0x80000000) ? ((r << 1) ^ 0x04c11db7) : (r << 1); t[i] = r >>> 0; }
  return t;
})();
function oggCrc(p) { let c = 0; for (let i = 0; i < p.length; i++) c = ((c << 8) ^ OGG_CRC[((c >>> 24) ^ p[i]) & 0xff]) >>> 0; return c; }
function oggPages(u8) {
  const pages = [];
  let o = 0;
  while (o + 27 <= u8.length && u8[o] === 0x4f && u8[o + 1] === 0x67 && u8[o + 2] === 0x67 && u8[o + 3] === 0x53) {
    const n = u8[o + 26];
    let len = 27 + n;
    for (let i = 0; i < n; i++) len += u8[o + 27 + i];
    pages.push(u8.slice(o, o + len));
    o += len;
  }
  return pages;
}
function concatOgg(buffers) {
  const out = [];
  let seq = 0, serial = null, offset = 0;
  buffers.forEach((buf, fi) => {
    let last = 0;
    for (const p of oggPages(new Uint8Array(buf))) {
      const dv = new DataView(p.buffer, p.byteOffset, p.byteLength);
      const lo = dv.getUint32(6, true), hi = dv.getUint32(10, true);
      const none = lo === 0xffffffff && hi === 0xffffffff;
      const g = none ? -1 : hi * 4294967296 + lo;
      if (fi > 0 && g === 0) continue; // bỏ phần đầu (OpusHead/OpusTags) của các file sau
      if (serial === null) serial = dv.getUint32(14, true);
      dv.setUint32(14, serial, true);
      dv.setUint32(18, seq++, true);
      p[5] &= ~0x04;
      if (fi > 0) p[5] &= ~0x02;
      if (g > 0) {
        const ng = g + offset;
        dv.setUint32(6, ng % 4294967296, true);
        dv.setUint32(10, Math.floor(ng / 4294967296), true);
        last = g;
      }
      out.push(p);
    }
    offset += last;
  });
  if (out.length) out[out.length - 1][5] |= 0x04;
  for (const p of out) {
    const dv = new DataView(p.buffer, p.byteOffset, p.byteLength);
    dv.setUint32(22, 0, true);
    dv.setUint32(22, oggCrc(p), true);
  }
  return new Blob(out, { type: 'audio/ogg' });
}

/* ---------------------------- Tủ sách: nút bấm ---------------------------- */
$('#btnAdd').onclick = () => openSheet('#sheetAdd');
$('#btnPick').onclick = () => $('#fileInput').click();
$('#fileInput').onchange = async e => {
  const files = [...e.target.files];
  e.target.value = '';
  closeSheet();
  await importFiles(files);
};
$('#btnUrl').onclick = () => importUrl($('#urlInput').value.trim());
$('#urlInput').addEventListener('keydown', e => { if (e.key === 'Enter') importUrl(e.target.value.trim()); });
$('#scrim').onclick = () => closeSheet();
$('#btnSample').onclick = async () => {
  const blob = new Blob([SAMPLE_BOOK], { type: 'text/plain' });
  await importFiles([new File([blob], 'Ngọn đèn bên sông.txt', { type: 'text/plain' })]);
};

// Kéo bảng xuống để đóng
for (const sh of $$('.sheet')) {
  let y0 = null;
  sh.addEventListener('touchstart', e => { y0 = sh.scrollTop <= 0 ? e.touches[0].clientY : null; }, { passive: true });
  sh.addEventListener('touchmove', e => {
    if (y0 == null) return;
    const dy = e.touches[0].clientY - y0;
    if (dy > 0) { sh.style.transition = 'none'; sh.style.transform = `translateY(${dy}px)`; }
  }, { passive: true });
  sh.addEventListener('touchend', e => {
    if (y0 == null) return;
    const dy = e.changedTouches[0].clientY - y0;
    sh.style.transition = sh.style.transform = '';
    y0 = null;
    if (dy > 90) closeSheet();
  });
}

const SAMPLE_BOOK = `Chương 1: Chuyến đò cuối ngày

Bến sông Lam vào giờ chiều thường vắng. Gió từ phía bãi ngô thổi xuống, mang theo mùi đất ẩm và mùi khói rơm của những bếp lửa đang nhóm. Ông Tư ngồi ở đầu mũi đò, tay vẫn giữ cây sào, mắt nhìn về phía bờ bên kia, nơi con đường đất đỏ uốn quanh hàng tre rồi mất hút.

Đã ba mươi năm ông chèo chuyến đò này. Ba mươi năm, ông thuộc từng khúc quanh, từng vạt bãi bồi, biết mùa nào nước dâng, mùa nào nước cạn. Người trong làng bảo ông đọc được sông như người ta đọc sách. Ông chỉ cười, bảo rằng sông dạy ông nhiều hơn ông hiểu sông.

Chiều hôm ấy, khi mặt trời đã xuống thấp sau rặng núi, một cô bé chạy xuống bến. Cô ôm trên tay một chiếc đèn lồng giấy đã cũ, màu đỏ phai, khung tre cong vênh vì mưa nắng.

“Ông ơi, ông còn chở chuyến nữa không ạ?”

Ông Tư nhìn cô bé, rồi nhìn trời. Mây đã kéo về phía thượng nguồn, nước bắt đầu đục. Lẽ ra ông sẽ nói không. Nhưng có điều gì đó trong đôi mắt cô bé khiến ông gật đầu.

“Lên đi cháu. Ngồi giữa đò cho vững.”

Chương 2: Ngọn đèn lồng

Đò rời bến. Tiếng sào chạm đáy sông nghe lộc cộc, đều đặn như tiếng tim đập. Cô bé ngồi im, ôm chặt chiếc đèn trong lòng, như sợ nó bay mất theo gió.

“Đèn của ai vậy cháu?” ông hỏi.

“Của bà cháu ạ. Ngày trước bà hay thắp đèn này đứng ở bến chờ ông cháu đi buôn về. Bà bảo, chỉ cần có ánh đèn, người đi xa sẽ biết đường về nhà.”

Ông Tư lặng đi. Ông nhớ ra rồi. Bà cụ Hai ở xóm Bãi, người đàn bà năm nào cũng đứng ở bến với ngọn đèn đỏ mỗi khi mùa nước lên. Ông đã chở chồng bà qua sông không biết bao nhiêu lần, cho đến một năm lũ lớn, chuyến buôn ấy không ai trở về.

“Bà cháu mất mùa xuân năm nay,” cô bé nói nhỏ. “Cháu muốn mang đèn sang bên kia sông, thắp ở chỗ bà hay đứng. Để bà biết đường.”

Gió thổi mạnh hơn. Mặt nước gợn lên từng đợt sóng nhỏ, vỗ vào mạn đò. Ông Tư không nói gì nữa, chỉ đẩy sào mạnh hơn, đều hơn.

Chương 3: Bên kia sông

Khi đò cập bến bên kia, trời đã nhá nhem. Cô bé nhảy lên bờ, chạy tới gốc đa già, nơi có một bậc đá mòn nhẵn. Ông Tư buộc đò rồi đi theo, rút trong túi áo ra bao diêm.

Ngọn lửa nhỏ bùng lên trong lòng đèn. Ánh đỏ hắt lên khuôn mặt cô bé, lên rễ đa sần sùi, lên mặt nước đang chảy xiết phía dưới. Trong một khoảnh khắc, ông Tư thấy như mình trở lại ba mươi năm trước, khi còn là chàng trai trẻ đứng ở chính bến này, nhìn người đàn bà cầm đèn chờ chồng.

“Đẹp quá,” cô bé thì thầm.

“Ừ, đẹp lắm,” ông nói. “Bà cháu chắc là thấy rồi.”

Họ ngồi bên nhau cho tới khi trăng lên. Ngọn đèn cháy đều, không chao, không tắt, dù gió sông vẫn thổi. Người ta bảo, đêm ấy ai ở xóm Bãi nhìn ra sông cũng thấy một đốm sáng đỏ ấm áp bên kia bờ, như một lời chào.

Chương 4: Mùa nước sau

Từ đó, mỗi chiều cuối tháng, ông Tư lại chở cô bé qua sông. Họ thắp đèn ở gốc đa, ngồi một lúc, rồi về. Dần dần, những người khác trong làng cũng mang đèn tới. Người thắp cho cha mẹ, người thắp cho bạn cũ, người thắp chỉ vì thấy lòng mình ấm lại.

Bến sông vắng ngày nào giờ chiều chiều lại lấp lánh ánh đèn. Ông Tư vẫn chèo đò, vẫn đọc sông như đọc sách. Nhưng giờ đây, mỗi lần nhìn những đốm sáng nhỏ trôi trên mặt nước, ông hiểu thêm một điều mà ba mươi năm sông chưa dạy ông: rằng có những con đường về nhà không nằm trên mặt đất, mà nằm trong lòng người còn nhớ.

Hết.`;

/* ---------------------------- Cài lên màn hình chính ---------------------------- */
let installAsk = null;
if (!NATIVE) {
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iPhone|iPad/.test(navigator.userAgent);
  if (ios && !installed) $('#btnInstall').hidden = false;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installAsk = e; $('#btnInstall').hidden = false; });
  window.addEventListener('appinstalled', () => { $('#btnInstall').hidden = true; });
  $('#btnInstall').onclick = async () => {
    if (!installAsk) { toast('Trong Safari: bấm nút Chia sẻ, rồi chọn “Thêm vào MH chính”', 6000); return; }
    installAsk.prompt();
    await installAsk.userChoice;
    installAsk = null;
    $('#btnInstall').hidden = true;
  };
}

/* ---------------------------- Khởi động ---------------------------- */
// Chờ mọi file mã nạp xong rồi mới chạy
window.addEventListener('DOMContentLoaded', async () => {
  applySettings();
  $('#appVer').textContent = 'Trang Sách AI, bản thương mại ' + APP_VER;
  if (!NATIVE && 'serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => { /* chạy được cả khi không có SW */ });
  }
  try { navigator.storage?.persist?.(); } catch { /* */ }
  initStable();
  initCuonHut();
  initCauHay();
  initChamSoc();
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', toMau);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) toMau(); });   // mở lại app sang ngày mới: đổi bộ theo lễ
  await importShared();
  await refreshLibrary();
  setTimeout(napTranh, 6000);
});
