'use strict';

/* =====================================================================
   Màn nghe, hẹn giờ ngủ, âm nền, mục tiêu ngày, hành trình, dấu trang, tìm trong sách
   ===================================================================== */

/* ---------------------------- Màn nghe ---------------------------- */
const Player = {
  keo: false,   // đang kéo thanh vị trí

  mo() {
    if (!R.book || !$('#player').hidden) return;
    if (readerEl.classList.contains('nen')) hienLai();
    pushNav(() => this.an());
    $('#player').hidden = false;
    TTS.updateMini();
    thanhMay();
    // tính danh sách câu sau khi màn đã hiện, để mở không bị khựng
    setTimeout(() => {
      if (!R.book || $('#player').hidden || TTS.playing || R.busy) return;
      if (TTS.aiPaused && (TTS.unitsCh !== R.ch || TTS.units[TTS.ui]?.page !== R.page)) TTS.halt();
      if (!TTS.aiPaused) TTS.ready();
      this.dong();
    }, 60);
  },
  an() {
    $('#player').hidden = true;
    TTS.updateMini();
    thanhMay();
    spareSoon();
  },

  // cập nhật chữ: tên sách, chương, câu đang đọc
  dong() {
    if ($('#player').hidden || !R.book) return;
    const dat = (sel, t) => { const e = $(sel); if (e.textContent !== t) e.textContent = t; };
    dat('#plBook', R.rec.title);
    dat('#plCh', R.book.chapters[R.ch].title || R.rec.title);
    if (this.keo) return;
    const n = TTS.unitsCh === R.ch ? TTS.units.length : 0, k = clamp(TTS.ui, 0, Math.max(0, n - 1));
    dat('#plLine', n ? TTS.units[k].text : '');
    const s = $('#plSeek');
    s.max = Math.max(1, n - 1);
    s.value = k;
    s.disabled = !n;
  },
  sync() {
    if ($('#player').hidden) return;
    $('#plSleepTxt').textContent = Hen.nhan();
    $('#plTuneTxt').textContent = S.nen ? Nen.TEN[S.nen] : 'Âm nền';
    $('#plSleep').classList.toggle('on', Hen.co());
    $('#plTune').classList.toggle('on', !!S.nen);
    this.dong();
  },

  nhay(sec) {
    const a = TTS.audio, song = (TTS.playing || TTS.aiPaused) && TTS.cur && a && isFinite(a.duration);
    if (!song) { TTS.skip(sec < 0 ? -2 : 2); return; }
    // đang ở đầu đoạn âm thanh: lùi hẳn sang đoạn trước
    if (sec < 0 && a.currentTime < 3 && TTS.cur.s > 0) { TTS.ui = TTS.cur.s; TTS.skip(-2); return; }
    TTS.seekBy(sec);
  },
};

// Nút ▶ ở tủ sách: mở sách, mở màn nghe và đọc tiếp luôn
async function ngheTiep(id) {
  TTS.unlockAudio();   // phải gọi ngay lúc bấm thì trình duyệt mới cho phát tiếng
  Nen.moKhoa();
  if (!(await openBook(id))) return;
  Player.mo();
  if (!TTS.dangPhat()) TTS.start();
}

/* ---------------------------- Hẹn giờ ngủ ---------------------------- */
const Hen = {
  han: 0, chuong: false,

  co() { return this.han > 0 || this.chuong; },
  dat(v) {
    this.chuong = v === 'ch';
    this.han = Number(v) > 0 ? Date.now() + Number(v) * MIN : 0;
    this.to(1);
    for (const b of $('#sleepSeg').children) b.classList.toggle('on', b.dataset.v === String(v));
    Player.sync();
  },
  nhan() {
    if (this.chuong) return 'Hết chương';
    if (!this.han) return 'Hẹn giờ';
    return `Còn ${Math.max(1, Math.ceil((this.han - Date.now()) / MIN))} phút`;
  },
  to(k) { if (TTS.audio) TTS.audio.volume = k; Nen.nho(k); },

  // gọi đều đặn theo nhịp của tiếng đang phát, nên vẫn đúng giờ khi màn hình tắt
  xem() {
    if (!this.han) return;
    const con = this.han - Date.now();
    if (con <= 0) {
      const nghe = TTS.dangPhat();
      if (nghe) { TTS.pause(); Ke.sapNgu(); }
      this.dat('0');
      if (nghe) toast('Đã tắt theo giờ hẹn. Chúc bạn ngủ ngon', 5000);
      return;
    }
    if (con < 30000) this.to(clamp(con / 30000, 0.03, 1));
    const t = this.nhan();
    if ($('#plSleepTxt').textContent !== t) $('#plSleepTxt').textContent = t;
  },
};

/* ---------------------------- Âm nền: app tự tạo, không cần file, không cần mạng ---------------------------- */
const Nen = {
  TEN: { mua: 'Mưa', lua: 'Lửa trại', song: 'Sóng biển', de: 'Đêm quê' },
  ctx: null, src: null, gain: null, loai: '', he: 1, kho: {}, nghi: 0,

  moKhoa() {
    if (!S.nen) return;
    try {
      if (!this.ctx) {
        this.ctx = new (window.AudioContext || window.webkitAudioContext)();
        this.gain = this.ctx.createGain();
        this.gain.gain.value = 0;
        this.gain.connect(this.ctx.destination);
      }
      if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    } catch (e) { console.error(e); }
  },
  muc() { return Math.pow(clamp(Number(S.nenVol) || 45, 5, 100) / 100, 1.6) * 0.55 * this.he; },
  chinh(nhanh) { if (this.gain && this.loai) this.gain.gain.setTargetAtTime(this.muc(), this.ctx.currentTime, nhanh ? 0.1 : 0.6); },
  nho(k) { if (this.he === k) return; this.he = k; this.chinh(true); },

  sync() {
    const can = TTS.dangPhat() && S.nen && this.TEN[S.nen] ? S.nen : '';
    if (can === this.loai) return;
    try {
      if (this.src) {
        const cu = this.src;
        this.src = null;
        this.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.15);
        cu.stop(this.ctx.currentTime + 0.7);
      }
      this.loai = can;
      clearTimeout(this.nghi);
      if (!can) { this.nghi = setTimeout(() => { if (!this.loai) this.ctx?.suspend().catch(() => {}); }, 1200); return; }
      this.moKhoa();
      const s = this.src = this.ctx.createBufferSource();
      s.buffer = this.kho[can] = this.kho[can] || this.tao(can);
      s.loop = true;
      s.connect(this.gain);
      s.start();
      this.chinh();
    } catch (e) { console.error(e); this.loai = can; }   // âm nền hỏng không được làm ngắt giọng đọc
  },

  // Tạo một vòng âm thanh, hai đầu nối êm vào nhau
  tao(loai) {
    const sr = 24000, dai = { mua: 11, lua: 13, song: 18, de: 12 }[loai], n = sr * dai, noi = sr;
    const buf = this.ctx.createBuffer(2, n, sr), rnd = () => Math.random() * 2 - 1, TAU = Math.PI * 2;
    for (let c = 0; c < 2; c++) {
      const x = new Float32Array(n + noi);
      let a = 0, b = 0, d = 0;
      if (loai === 'mua') {
        for (let i = 0; i < x.length; i++) { const w = rnd(); a += 0.32 * (w - a); b += 0.03 * (a - b); x[i] = (a - b) * 0.42; }
        for (let k = 0; k < dai * 26; k++) {   // giọt mưa rơi gần
          const o = Math.floor(Math.random() * (x.length - 1200)), f = 900 + Math.random() * 1800, v = 0.05 + Math.random() * 0.11;
          for (let i = 0; i < 1200; i++) x[o + i] += Math.sin(TAU * f * i / sr) * Math.exp(-i / 170) * v;
        }
      } else if (loai === 'lua') {
        for (let i = 0; i < x.length; i++) { const w = rnd(); a += 0.02 * (w - a); b += 0.25 * (w - b); x[i] = a * 1.9 * (0.8 + 0.2 * Math.sin(TAU * i / sr * 0.31)) + b * 0.03; }
        for (let k = 0; k < dai * 9; k++) {    // tiếng củi nổ lách tách
          const o = Math.floor(Math.random() * (x.length - 900)), v = 0.12 + Math.pow(Math.random(), 3) * 0.5, t = 25 + Math.random() * 120;
          for (let i = 0; i < 900; i++) { d += 0.6 * (rnd() - d); x[o + i] += d * Math.exp(-i / t) * v; }
        }
      } else if (loai === 'song') {
        for (let i = 0; i < x.length; i++) {   // hai con sóng nối nhau, mỗi con 9 giây
          const p = (i / sr % 9) / 9, e = p < 0.38 ? Math.pow(p / 0.38, 2) : Math.pow(1 - (p - 0.38) / 0.62, 1.7), w = rnd();
          a += (0.05 + 0.3 * e) * (w - a); b += 0.015 * (w - b);
          x[i] = a * (0.09 + 0.55 * e) + b * 0.7;
        }
      } else {
        const con = c ? [[4350, 0.93, 0.2], [3900, 1.37, 0.7]] : [[4520, 1.11, 0], [3750, 1.63, 0.5]];
        for (let i = 0; i < x.length; i++) { const w = rnd(); a += 0.02 * (w - a); x[i] = a * 0.7 * (0.7 + 0.3 * Math.sin(TAU * i / sr / 6)); }
        for (const [f, nhip, lech] of con) for (let t0 = lech; t0 < x.length / sr - 0.3; t0 += nhip) {   // dế gáy từng tràng ngắn
          for (let k = 0; k < 4; k++) {
            const o = Math.floor((t0 + k * 0.055) * sr), m = Math.floor(sr * 0.04);
            for (let i = 0; i < m && o + i < x.length; i++) x[o + i] += Math.sin(TAU * f * i / sr) * Math.sin(Math.PI * i / m) * 0.055;
          }
        }
      }
      const out = buf.getChannelData(c);
      for (let i = 0; i < n; i++) out[i] = i < noi ? x[i] * Math.sqrt(i / noi) + x[n + i] * Math.sqrt(1 - i / noi) : x[i];
    }
    return buf;
  },
};

/* ---------------------------- Đếm thời gian đọc và nghe ---------------------------- */
const ngayCua = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const Dem = {
  so: (() => { try { return JSON.parse(localStorage.getItem('tstm-dem')) || {}; } catch { return {}; } })(),   // ngày -> số giây
  cuoi: 0, lanLat: 0, ghi: 0, vuaDat: false,

  cong(giay) {
    const d = ngayCua(), truoc = this.so[d] || 0, dich = Number(S.mucTieu) * 60;
    this.so[d] = Math.round((truoc + giay) * 10) / 10;
    if (dich && truoc < dich && this.so[d] >= dich) this.vuaDat = true;
    if (this.vuaDat && !document.hidden) { this.vuaDat = false; toast(`Đủ ${fmtMin(dich / 60)} hôm nay rồi 🌱`, 4000); }
    if (Date.now() - this.ghi > 15000) this.luu();
  },
  luu() { this.ghi = Date.now(); try { localStorage.setItem('tstm-dem', JSON.stringify(this.so)); } catch { /* */ } },
  // theo nhịp của tiếng đang phát
  nghe(a) {
    const t = Date.now(), dt = (t - this.cuoi) / 1000;
    this.cuoi = t;
    if (!a.paused && dt > 0 && dt < 10) this.cong(dt);
  },
  // tự đọc: tính từ lần lật trước, mỗi trang tối đa 2 phút
  lat() {
    const t = Date.now(), dt = (t - this.lanLat) / 1000;
    this.lanLat = t;
    if (!TTS.playing && dt > 2) this.cong(Math.min(dt, dt > 600 ? 0 : 120));
  },
  nay() { return this.so[ngayCua()] || 0; },
  tong() { return Object.values(this.so).reduce((a, b) => a + b, 0); },
  gop(so) { for (const [d, v] of Object.entries(so || {})) if (/^\d{4}-\d\d-\d\d$/.test(d) && v > 0) this.so[d] = Math.max(this.so[d] || 0, Number(v)); this.luu(); },

  // dải mục tiêu ở tủ sách
  ve(coSach) {
    const box = $('#goal'), dich = Number(S.mucTieu);
    box.hidden = !coSach || !dich;
    if (box.hidden) return;
    const phut = Math.floor(this.nay() / 60), t = new Date(), thu = (t.getDay() + 6) % 7;
    const cham = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((ten, i) => {
      const s = this.so[ngayCua(new Date(t.getFullYear(), t.getMonth(), t.getDate() - thu + i))] || 0;
      return `<i class="${s >= dich * 60 ? 'du' : s >= 60 ? 'co' : ''}${i === thu ? ' nay' : ''}">${ten}</i>`;
    }).join('');
    box.innerHTML = `<span class="g-chu"><b>${phut >= dich ? `Hôm nay đã đủ ${phut} phút` : `Hôm nay ${phut}/${dich} phút`}</b><span class="prog"><i style="width:${Math.min(100, phut / dich * 100)}%"></i></span></span><span class="g-tuan" aria-hidden="true">${cham}</span>`;
  },
};

// Mầm lớn dần theo tổng giờ đọc và nghe, không bao giờ héo
const MAM = [[0, '🌰', 'Hạt giống'], [1, '🌱', 'Mầm non'], [5, '🌿', 'Cây con'], [15, '🪴', 'Cây xanh'], [40, '🌳', 'Cây lớn'], [100, '🌸', 'Cây nở hoa'], [250, '🍎', 'Cây sai quả']];
let thangXem = null;
async function moHanhTrinh() {
  thangXem = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  await veHanhTrinh();
  for (const b of $('#sheetJourney .seg').children) b.classList.toggle('on', b.dataset.v === S.mucTieu);
  openSheet('#sheetJourney');
}
async function veHanhTrinh() {
  const gio = Dem.tong() / 3600, bac = MAM.findLastIndex ? MAM.findLastIndex(m => gio >= m[0]) : MAM.filter(m => gio >= m[0]).length - 1;
  const [tu, , ten] = MAM[bac], sau = MAM[bac + 1];
  const books = await DB.allBooks(), notes = await DB.allNotes().catch(() => []);
  const y = thangXem.getFullYear(), m = thangXem.getMonth(), dau = (thangXem.getDay() + 6) % 7, so = new Date(y, m + 1, 0).getDate(), nay = ngayCua();
  let o = '<i></i>'.repeat(dau);
  for (let d = 1; d <= so; d++) {
    const k = ngayCua(new Date(y, m, d)), p = (Dem.so[k] || 0) / 60;
    o += `<i class="o${p >= 60 ? 4 : p >= 30 ? 3 : p >= 10 ? 2 : p >= 1 ? 1 : 0}${k === nay ? ' nay' : ''}" title="${p >= 1 ? fmtMin(p) : ''}">${d}</i>`;
  }
  books.forEach(b => Vuon.nhan(b));
  const xong = Vuon.hoa();
  $('#journey').innerHTML = `
    ${Vuon.ve(bac, dam(BO[boDangDung()].mau[0]))}
    <div id="vuonKet" class="vuon-ket" aria-live="polite">${xong.length ? '<small>Chạm vào một bông hoa để xem lại cuốn đó</small>' : '<small>Đọc xong một cuốn, vườn nở một bông hoa</small>'}</div>
    <div class="mam"><div><b>${ten}</b><small>${sau ? `Thêm ${fmtMin(Math.max(1, (sau[0] - gio) * 60))} đọc và nghe nữa là thành ${sau[2].toLowerCase()}` : 'Cảm ơn bạn đã ở bên sách lâu đến vậy'}</small><span class="prog"><i style="width:${sau ? Math.max(2, (gio - tu) / (sau[0] - tu) * 100) : 100}%"></i></span></div></div>
    <div class="so-lieu"><div><b>${gio >= 10 ? Math.round(gio) : Math.floor(gio * 10) / 10}</b><small>giờ bên sách</small></div><div><b>${Object.values(Dem.so).filter(s => s >= 60).length}</b><small>ngày có sách</small></div><div><b>${xong.length}</b><small>cuốn đã xong</small></div><div><b>${notes.filter(n => n.loai !== 'dau').length}</b><small>câu hay</small></div></div>
    <div class="lich-dau"><button class="icon-btn" id="thTruoc" aria-label="Tháng trước"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button><b>Tháng ${m + 1}, ${y}</b><button class="icon-btn" id="thSau" aria-label="Tháng sau"${y === new Date().getFullYear() && m === new Date().getMonth() ? ' disabled' : ''}><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button></div>
    <div class="lich">${['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map(t => `<em>${t}</em>`).join('')}${o}</div>
    <p class="hint">Màu càng đậm, hôm đó đọc càng lâu. Ngày trống không sao cả, cây không héo.</p>
    ${xong.length ? `<h3>Đã đọc xong</h3>${xong.map(([, h]) => `<p class="xong">${esc(h.ten)}</p>`).join('')}` : ''}`;
  for (const b of $$('#journey .hoa')) b.onclick = () => Vuon.cham(b.dataset.id, b).catch(console.error);
  const hang = $('#journey .hang-hoa');
  hang.scrollLeft = hang.scrollWidth;   // vườn dài: thấy bông mới nhất trước
  const doi = n => { thangXem = new Date(y, m + n, 1); veHanhTrinh(); };
  $('#thTruoc').onclick = () => doi(-1);
  $('#thSau').onclick = () => doi(1);
}

/* ---------------------------- Tới một chỗ trong sách ---------------------------- */
// Tìm lần thứ `thu` chữ `tim` trong chương đang mở, lật tới đó và tô sáng vài giây
function toiChu(tim, thu = 0) {
  const w = document.createTreeWalker(contentEl, NodeFilter.SHOW_TEXT), nodes = [];
  let all = '', n;
  while ((n = w.nextNode())) { nodes.push([n, all.length]); all += n.nodeValue; }
  const gon = foldVN(all), can = foldVN(tim);
  let i = -1;
  for (let k = 0; k <= thu; k++) { const j = gon.indexOf(can, i + 1); if (j < 0) break; i = j; }
  if (i < 0 || gon.length !== all.length) return false;
  const tai = o => { let k = nodes.length - 1; while (k > 0 && nodes[k][1] > o) k--; return [nodes[k][0], Math.min(o - nodes[k][1], nodes[k][0].nodeValue.length)]; };
  const r = document.createRange();
  try { r.setStart(...tai(i)); r.setEnd(...tai(i + can.length)); } catch { return false; }
  show(R.ch, pageOfRect(r.getClientRects()[0] || r.getBoundingClientRect()));
  if (window.CSS && CSS.highlights && window.Highlight) {
    const h = new Highlight(r);
    CSS.highlights.set('tim', h);
    setTimeout(() => { if (CSS.highlights.get('tim') === h) CSS.highlights.delete('tim'); }, 6000);
  }
  return true;
}
// Mở sách tới đúng chỗ của một câu đã lưu / dấu trang. Gọi khi bảng đang mở.
function toiGhi(g) {
  luiRoi(async () => {
    if (!$('#player').hidden) await new Promise(res => luiRoi(res));
    if (R.rec?.id === g.book) { if (readerEl.classList.contains('nen')) hienLai(); }
    else {
      if (!(await DB.getBook(g.book))) { toast('Cuốn này không còn trong tủ sách', 4000); return; }
      if (!(await openBook(g.book))) return;
    }
    if (!R.book.chapters[g.ch]) return;
    setUI(false);
    show(g.ch, { frac: g.frac || 0 });
    if (g.text && g.loai !== 'dau') toiChu(g.text);
    if (TTS.playing) TTS.restartFromPage(); else TTS.updateMini();
  });
}

/* ---------------------------- Dấu trang ---------------------------- */
const trangCua = g => Math.floor((g.frac || 0) * R.pages + 0.001);
async function danhDau() {
  const cu = (await DB.allNotes()).find(g => g.loai === 'dau' && g.book === R.rec.id && g.ch === R.ch && trangCua(g) === R.page);
  if (cu) { await DB.delNote(cu.id); toast('Đã bỏ dấu trang này'); return; }
  const u = splitUnits(contentEl).find(x => pageOfRect(x.range.getClientRects()[0] || x.range.getBoundingClientRect()) >= R.page);
  await DB.putNote({ id: 'd' + Date.now().toString(36), loai: 'dau', book: R.rec.id, bookTitle: R.rec.title, ch: R.ch, chTitle: R.book.chapters[R.ch].title || '', frac: R.page / R.pages, text: (u?.text || '').slice(0, 160), t: Date.now() });
  toast('Đã đánh dấu. Xem lại trong Câu hay, mục Dấu trang', 3500);
}

/* ---------------------------- Tìm trong sách ---------------------------- */
let timLuot = 0;
const chuTron = html => new DOMParser().parseFromString(html, 'text/html').body.textContent;
async function timTrongSach() {
  const tim = $('#findInput').value.trim().replace(/\s+/g, ' '), box = $('#findList'), luot = ++timLuot, book = R.book;
  box.innerHTML = '';
  if (foldVN(tim).length < 2) { $('#findInfo').textContent = 'Hãy gõ ít nhất 2 chữ cái.'; return; }
  $('#findInput').blur();
  $('#findInfo').textContent = 'Đang tìm…';
  const can = foldVN(tim), MAX = 100;
  let n = 0, nghi = Date.now();
  for (let ch = 0; ch < book.chapters.length && n < MAX; ch++) {
    if (Date.now() - nghi > 30) { await sleep(0); nghi = Date.now(); }
    if (luot !== timLuot || R.book !== book) return;
    const chu = chuTron(book.chapters[ch].html), gon = foldVN(chu), thang = gon.length === chu.length;
    for (let i = gon.indexOf(can), thu = 0; i >= 0 && n < MAX; i = gon.indexOf(can, i + 1), thu++) {
      const b = document.createElement('button'), nguon = thang ? chu : gon;
      b.className = 'toc-item tim-dong';
      const s = Math.max(0, i - 40);
      b.innerHTML = `<small>${esc(book.chapters[ch].title || 'Chương ' + (ch + 1))}</small>${s ? '…' : ''}${esc(nguon.slice(s, i))}<mark>${esc(nguon.slice(i, i + can.length))}</mark>${esc(nguon.slice(i + can.length, i + can.length + 60))}…`;
      const frac = i / gon.length, lan = thu;
      b.onclick = () => {
        closeSheet(); setUI(false);
        show(ch, { frac });
        toiChu(tim, lan);
        if (TTS.playing) TTS.restartFromPage();
      };
      box.append(b);
      n++;
    }
  }
  $('#findInfo').textContent = n >= MAX ? `Hiện ${MAX} chỗ đầu tiên. Gõ thêm chữ để tìm hẹp lại.` : n ? `Có ${n} chỗ.` : `Không thấy “${tim}” trong sách này.`;
}

/* ---------------------------- Lấy khoá từng bước ---------------------------- */
async function nhanKhoa(text) {
  const kq = $('#keyResult'), dong = t => { kq.textContent = t; };
  if (!Keys.add(text)) {
    dong(Keys.list.some(k => k.key === String(text).trim()) ? 'Khoá này đã có sẵn trong app rồi.' : 'Chưa thấy khoá. Hãy sao chép lại khoá ở trang Google, rồi giữ tay vào ô trên và chọn Dán.');
    return;
  }
  $('#keyBox').value = '';
  clearAiError();
  dong('Đang kiểm tra khoá…');
  const k = Keys.list[Keys.list.length - 1];
  for (let i = 0; i < 60 && k.checking; i++) await sleep(250);
  dong(k.bad ? 'Google báo khoá này không đúng. Hãy tạo khoá mới rồi sao chép lại.' : !navigator.onLine || k.checking ? 'Đã lưu khoá. Khi có mạng app sẽ kiểm tra.' : 'Khoá dùng được. Giờ bạn mở sách và bấm Nghe sách là xong.');
}

/* ---------------------------- Có gì mới ---------------------------- */
const MOI = [
  ['v3 · 25.12.26', ['Món quà nhỏ ở góc màn hình vào ngày lễ: bấm để biết hôm nay là ngày gì', 'Lần đầu nghe trong ngày, app nhắc vài câu hay lần trước rồi vào sách', 'Nhập tên để app gọi bạn', 'Khu vườn trong Hành trình: mỗi cuốn đọc xong nở một bông hoa', 'Bấm dừng rồi phát thật nhanh không còn bị im tiếng']],
  ['v2 · 25.12.26', ['45 bộ giao diện có tranh, tự đổi theo mùa, ngày lễ và sinh nhật', 'Màn nghe mới: tranh lớn, câu đang đọc, tới lui 15 giây', 'Về tủ sách vẫn nghe tiếp', 'Câu hay sau mỗi chương, sổ câu hay, ảnh để chia sẻ', 'Âm nền: mưa, lửa trại, sóng biển, đêm quê', 'Hẹn giờ ngủ nhỏ tiếng dần, hoặc dừng khi hết chương', 'Mục tiêu mỗi ngày và hành trình', 'Dấu trang và tìm chữ trong sách', 'Mở sách và lật trang nhanh hơn nhiều']],
  ['v1 · 24.12.26', ['Bản đầu tiên: tự nối tiếng khi có cuộc gọi, khoá giữ kho sách, nhắc sao lưu, tạo lại đoạn bị lạc giọng, chép báo lỗi']],
];

/* ---------------------------- Gắn nút ---------------------------- */
function initCuonHut() {
  $('#plDown').onclick = $('#plLine').onclick = () => { if (!$('#player').hidden && !openSheetEl) history.back(); };
  $('#plBack').onclick = () => Player.nhay(-15);
  $('#plFwd').onclick = () => Player.nhay(15);
  const seek = $('#plSeek');
  seek.oninput = () => { Player.keo = true; const u = TTS.units[seek.value]; if (u) $('#plLine').textContent = u.text; };
  seek.onchange = () => { Player.keo = false; if (!TTS.units.length) return; TTS.ui = Number(seek.value); TTS.skip(0); };
  $('#plToc').onclick = () => $('#btnToc').onclick();
  const tune = sel => { openSheet('#sheetTune'); setTimeout(() => $(sel).closest('.row').scrollIntoView({ block: 'nearest' }), 50); };
  $('#plSleep').onclick = () => tune('#sleepSeg');
  $('#plTune').onclick = () => tune('#nenVol');
  $('#plVoice').onclick = $('#setVoice').onclick = () => { fillAiUI(); openSheet('#sheetTts'); };
  $('#sleepSeg').onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    Hen.dat(b.dataset.v);
    if (b.dataset.v !== '0') toast(b.dataset.v === 'ch' ? 'App sẽ dừng khi hết chương này' : `App sẽ dừng sau ${b.dataset.v} phút`);
  };
  setInterval(() => Hen.xem(), 5000);

  const nenSeg = $('#sheetTune .seg[data-key=nen]'), toNen = () => { for (const b of nenSeg.children) b.classList.toggle('on', b.dataset.v === S.nen); };
  toNen();
  nenSeg.onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    S.nen = b.dataset.v;
    saveSettings(); toNen();
    Nen.moKhoa(); Nen.sync(); Player.sync();
    if (S.nen && !TTS.playing) toast('Âm nền sẽ chạy khi bạn bấm Phát');
  };
  $('#nenVol').value = S.nenVol;
  $('#nenVol').oninput = e => { S.nenVol = Number(e.target.value); Nen.chinh(true); };
  $('#nenVol').onchange = () => saveSettings();

  $('#miniOpen').onclick = () => Player.mo();
  $('#miniPlay').onclick = () => { TTS.dangPhat() ? TTS.pause() : TTS.start(); };

  $('#btnTheme').onclick = moGiaoDien;
  $('#btnJourney').onclick = $('#goal').onclick = moHanhTrinh;
  $('#sheetJourney .seg').onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    S.mucTieu = b.dataset.v;
    saveSettings();
    for (const o of b.parentElement.children) o.classList.toggle('on', o === b);
    Dem.ve(!!$('#shelf').children.length);
  };
  $('#btnSettings').onclick = () => {
    $('#setKey').textContent = Keys.list.length ? `Còn ~${Keys.totalLeft()} lượt · giọng ${S.accent === 'bac' ? 'miền Bắc' : 'miền Nam'}` : 'Chưa có khoá, bấm để thêm';
    veCauHayBat();
    veKeBat();
    $('#setTen').value = S.ten;
    openSheet('#sheetSettings');
    showStore();
  };
  $('#news').innerHTML = MOI.map(([v, ds]) => `<p><b>${v}</b></p><ul>${ds.map(d => `<li>${esc(d)}</li>`).join('')}</ul>`).join('');

  $('#keyGuide').onclick = $('#emptyKey').onclick = () => { $('#keyResult').textContent = ''; openSheet('#sheetKey'); };
  $('#keyPaste').onclick = async () => {
    const go = $('#keyBox').value.trim();
    if (go) { nhanKhoa(go); return; }
    let t = '';
    try { t = await navigator.clipboard.readText(); } catch { /* máy không cho app đọc bộ nhớ tạm */ }
    if (t) nhanKhoa(t);
    else { $('#keyResult').textContent = 'Hãy giữ tay vào ô trên, chọn Dán, rồi bấm nút lần nữa.'; $('#keyBox').focus(); }
  };

  $('#btnMark').onclick = () => danhDau().catch(e => toast('Không lưu được: ' + niceErr(e), 5000));
  $('#btnFind').onclick = () => { setUI(false); openSheet('#sheetFind'); setTimeout(() => $('#findInput').focus(), 320); };
  $('#findGo').onclick = timTrongSach;
  $('#findInput').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); timTrongSach(); } };

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) Dem.luu();
    else if (Dem.vuaDat) Dem.cong(0);
  });
  window.addEventListener('pagehide', () => Dem.luu());
}
