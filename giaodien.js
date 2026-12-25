'use strict';

/* =====================================================================
   Giao diện: 45 bộ (dữ liệu ở bo.js), tự đổi theo mùa và ngày lễ, hiệu ứng nhẹ.
   Nạp trước app.js; chỉ dùng $ và S bên trong hàm.
   ===================================================================== */

/* ---------------------------- Âm lịch Việt Nam (múi giờ +7, thuật toán Hồ Ngọc Đức) ---------------------------- */
function amLich(dd, mm, yy) {
  const PI = Math.PI, INT = Math.floor, TZ = 7;
  const jd = (d, m, y) => { const a = INT((14 - m) / 12), Y = y + 4800 - a, M = m + 12 * a - 3; return d + INT((153 * M + 2) / 5) + 365 * Y + INT(Y / 4) - INT(Y / 100) + INT(Y / 400) - 32045; };
  const newMoon = k => {
    const T = k / 1236.85, T2 = T * T, T3 = T2 * T, dr = PI / 180;
    let J = 2415020.75933 + 29.53058868 * k + 0.0001178 * T2 - 0.000000155 * T3 + 0.00033 * Math.sin((166.56 + 132.87 * T - 0.009173 * T2) * dr);
    const M = 359.2242 + 29.10535608 * k - 0.0000333 * T2 - 0.00000347 * T3;
    const N = 306.0253 + 385.81691806 * k + 0.0107306 * T2 + 0.00001236 * T3;
    const F = 21.2964 + 390.67050646 * k - 0.0016528 * T2 - 0.00000239 * T3;
    const s = x => Math.sin(x * dr);
    const C = (0.1734 - 0.000393 * T) * s(M) + 0.0021 * s(2 * M) - 0.4068 * s(N) + 0.0161 * s(2 * N) - 0.0004 * s(3 * N) + 0.0104 * s(2 * F)
      - 0.0051 * s(M + N) - 0.0074 * s(M - N) + 0.0004 * s(2 * F + M) - 0.0004 * s(2 * F - M) - 0.0006 * s(2 * F + N) + 0.0010 * s(2 * F - N) + 0.0005 * s(2 * N + M);
    const dt = T < -11 ? 0.001 + 0.000839 * T + 0.0002261 * T2 - 0.00000845 * T3 - 0.000000081 * T * T3 : -0.000278 + 0.000265 * T + 0.000262 * T2;
    J += C - dt;
    return INT(J + 0.5 + TZ / 24);
  };
  const sun = j => {
    const T = (j - 0.5 - TZ / 24 - 2451545) / 36525, T2 = T * T, dr = PI / 180;
    const M = 357.5291 + 35999.0503 * T - 0.0001559 * T2 - 0.00000048 * T * T2;
    const L0 = 280.46645 + 36000.76983 * T + 0.0003032 * T2;
    const D = (1.9146 - 0.004817 * T - 0.000014 * T2) * Math.sin(dr * M) + (0.019993 - 0.000101 * T) * Math.sin(2 * dr * M) + 0.00029 * Math.sin(3 * dr * M);
    let L = (L0 + D) * dr;
    L -= PI * 2 * INT(L / (PI * 2));
    return INT(L / PI * 6);
  };
  const month11 = y => { const k = INT((jd(31, 12, y) - 2415021) / 29.530588853); const nm = newMoon(k); return sun(nm) >= 9 ? newMoon(k - 1) : nm; };
  const leapOff = a11 => { const k = INT((a11 - 2415021.076998695) / 29.530588853 + 0.5); let last, i = 1, arc = sun(newMoon(k + i)); do { last = arc; i++; arc = sun(newMoon(k + i)); } while (arc !== last && i < 14); return i - 1; };
  const day = jd(dd, mm, yy), k = INT((day - 2415021.076998695) / 29.530588853);
  let start = newMoon(k + 1);
  if (start > day) start = newMoon(k);
  let a11 = month11(yy), b11 = a11;
  if (a11 >= start) a11 = month11(yy - 1); else b11 = month11(yy + 1);
  const diff = INT((start - a11) / 29);
  let leap = false, m = diff + 11;
  if (b11 - a11 > 365) { const off = leapOff(a11); if (diff >= off) { m = diff + 10; leap = diff === off; } }
  if (m > 12) m -= 12;
  return { d: day - start + 1, m, leap };
}

/* ---------------------------- Hôm nay dùng bộ nào ---------------------------- */
function phucSinh(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const t = h + l - 7 * m + 114;
  return new Date(y, Math.floor(t / 31) - 1, t % 31 + 1);
}
// ngày thứ `wd` (0 = Chủ nhật) lần `n` trong tháng
const thuTrongThang = (y, m, wd, n) => new Date(y, m - 1, 1 + (wd - new Date(y, m - 1, 1).getDay() + 7) % 7 + (n - 1) * 7);

// 30/4 và 2/9 không tự bật: khách là người Việt ở nước ngoài, để mỗi người tự chọn.
function boHomNay(now = new Date()) {
  const y = now.getFullYear(), m = now.getMonth() + 1, d = now.getDate(), today = new Date(y, m - 1, d);
  if (S.sinhNhat === `${m}-${d}`) return 'sinh-nhat';
  const al = amLich(d, m, y), am = al.leap ? 0 : al.m * 100 + al.d;
  if (am >= 1220 && am <= 1223) return 'ong-tao';
  if (am >= 1224 || (am >= 101 && am <= 110)) return 'tet';
  if (am >= 113 && am <= 115) return 'nguyen-tieu';
  if (am === 309 || am === 310) return 'gio-to';
  if (am === 504 || am === 505) return 'doan-ngo';
  if (am >= 713 && am <= 715) return 'vu-lan';
  if (am >= 810 && am <= 815) return 'trung-thu';
  const con = t => Math.round((t - today) / 86400000);   // còn mấy ngày tới lễ
  const gan = (t, truoc, sau = 0) => { const c = con(t); return c <= truoc && c >= -sau; };
  if (gan(phucSinh(y), 2, 1)) return 'phuc-sinh';
  if (gan(thuTrongThang(y, 5, 0, 2), 2)) return 'ngay-cua-me';
  if (gan(thuTrongThang(y, 6, 0, 3), 2)) return 'ngay-cua-bo';
  if (gan(thuTrongThang(y, 11, 4, 4), 1)) return 'ta-on';
  const md = m * 100 + d;
  const LE = [
    ['nam-moi', 1230, 1231], ['nam-moi', 101, 102], ['valentine', 212, 214], ['thay-thuoc', 227, 227], ['quoc-te-phu-nu', 306, 308],
    ['hanh-phuc', 320, 320], ['ca-thang-tu', 401, 401], ['sach-thieu-nhi', 402, 402], ['sach-vn', 421, 421], ['trai-dat', 422, 422],
    ['sach-the-gioi', 423, 423], ['lao-dong', 501, 501], ['thieu-nhi', 531, 601], ['gia-dinh', 628, 628], ['tinh-ban', 730, 730],
    ['hoa-binh', 921, 921], ['phu-nu-vn', 1018, 1020], ['halloween', 1028, 1031], ['quoc-te-dan-ong', 1119, 1119], ['nha-giao', 1120, 1120],
    ['giang-sinh', 1215, 1226],
  ];
  const le = LE.find(([, a, b]) => md >= a && md <= b);
  if (le) return le[0];
  return m >= 2 && m <= 4 ? 'xuan' : m >= 5 && m <= 7 ? 'ha' : m >= 8 && m <= 10 ? 'thu' : 'dong';
}

function banDem(now = new Date()) {
  if (S.dem === 'gio') { const h = now.getHours(); return h >= 21 || h < 6; }
  return S.dem === 'may' && matchMedia('(prefers-color-scheme: dark)').matches;
}
const boDaChon = () => (S.bo !== 'auto' && BO[S.bo] ? S.bo : boHomNay());
function boDangDung() {
  // trang giấy Đêm thì các bảng cũng phải tối theo, khỏi chói mắt
  if (!$('#library').hidden || S.theme !== 'night') { if (!banDem() || dam(BO[boDaChon()].mau[0])) return boDaChon(); }
  return 'dem-am';
}

/* ---------------------------- Tô màu toàn app ---------------------------- */
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const dam = h => { const [r, g, b] = rgb(h); return (r * 299 + g * 587 + b * 114) / 1000 < 110; };
const mo = (h, a) => `rgba(${rgb(h).join(',')},${a})`;
const pha = (a, b, k) => '#' + rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * k).toString(16).padStart(2, '0')).join('');
const GIAY = ['--paper', '--paper2', '--ink', '--muted', '--hl', '--desk', '--bar', '--bar-ink', '--drop'];

const Tranh = {
  url: (id, nho) => (BO[id].tranh ? `tranh/${nho ? 'nho/' : ''}${nho ? id + '.webp' : BO[id].tranh}` : tranhVe(id)),
  // tranh lớn chưa có trong máy (mất mạng) thì dùng bản nhỏ luôn có sẵn
  dat(img, id) {
    if (img.dataset.bo === id) return;
    img.dataset.bo = id;
    img.onerror = () => { img.onerror = null; img.src = this.url(id, true); };
    img.src = this.url(id);
  },
};
// Bộ chưa có tranh: vẽ cuốn sách mở và mầm xanh bằng chính màu của bộ
function tranhVe(id) {
  const [nen, the, chu, , nhan, , diem] = BO[id].mau;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 600"><defs><radialGradient id="g"><stop offset="0" stop-color="#ffe9a0" stop-opacity=".95"/><stop offset="1" stop-color="#ffe9a0" stop-opacity="0"/></radialGradient></defs><rect width="900" height="600" fill="${nen}"/><circle cx="700" cy="150" r="62" fill="${diem}" opacity=".45"/><path d="M0 430C160 350 300 380 450 410S760 340 900 400V600H0z" fill="${pha(nen, diem, .22)}"/><circle cx="450" cy="390" r="150" fill="url(#g)"/><path d="M450 505C370 455 250 450 160 478V508C260 490 370 498 450 540C530 498 640 490 740 508V478C650 450 530 455 450 505z" fill="${nhan}"/><path d="M450 498C380 440 262 436 172 464C262 420 384 420 450 470C516 420 638 420 728 464C638 436 520 440 450 498z" fill="${pha(the, '#ffffff', .4)}" stroke="${mo(chu, .25)}" stroke-width="3"/><path d="M450 470V372" stroke="#4f8f2c" stroke-width="9" stroke-linecap="round"/><path d="M450 384C404 384 380 356 376 322C420 324 448 348 450 384zM450 384C496 384 520 356 524 322C480 324 452 348 450 384z" fill="#6fb53c"/><g fill="#ffd96b"><circle cx="392" cy="270" r="6"/><circle cx="452" cy="236" r="5"/><circle cx="520" cy="262" r="7"/><circle cx="560" cy="320" r="4"/></g><rect y="560" width="900" height="40" fill="${nen}"/></svg>`;
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

function toMau() {
  const id = boDangDung(), b = BO[id], [nen, the, chu, chuMo, nhan, trenNut, diem] = b.mau, toi = dam(nen), root = document.documentElement;
  const dat = (o, el = root) => { for (const [k, v] of Object.entries(o)) el.style.setProperty(k, v); };
  dat({
    '--ui-bg': nen, '--ui-surface': the, '--sheet': toi ? pha(nen, the, .55) : the, '--ui-ink': chu, '--ui-muted': chuMo, '--ui-line': mo(chu, toi ? .16 : .14),
    '--accent': nhan, '--accent-ink': trenNut, '--diem': diem, '--danger': toi ? '#ffb4a8' : '#8f2219', '--the-trong': pha(nen, the, .7),
  });
  root.dataset.theme = toi ? 'dark' : 'light';
  root.dataset.bo = id;
  try { localStorage.setItem('tstm-mau', JSON.stringify([nen, chu])); } catch { /* */ }

  // trang đọc
  const giay = { '--paper': the, '--paper2': pha(the, chu, .1), '--ink': chu, '--muted': chuMo, '--hl': mo(nhan, .26), '--desk': pha(nen, chu, .18), '--bar': the, '--bar-ink': chu, '--drop': nhan };
  if (S.theme === 'chude') dat(giay, readerEl); else for (const k of GIAY) readerEl.style.removeProperty(k);
  // WebView đời cũ chưa hiểu biến màu trong ::highlight nên ghi thẳng màu
  $('#mauDoc').textContent = `::highlight(tim){background-color:${mo(nhan, .38)}}` + (S.theme === 'chude' ? `#reader[data-theme="chude"] ::highlight(tts){background-color:${mo(nhan, .26)}}` : '');

  Tranh.dat($('#heroImg'), id);
  Tranh.dat($('#plImg'), id);
  hieuUng(b.hieu);
  thanhMay();
  Qua.ve();
}

// Màu thanh trạng thái của điện thoại khớp với màn đang mở
function thanhMay() {
  const b = BO[boDangDung()], doc = !readerEl.hidden && !readerEl.classList.contains('nen') && $('#player').hidden;
  const mau = doc ? getComputedStyle(readerEl).getPropertyValue('--paper').trim() || '#f6eedd' : b.tren || b.mau[0];
  $('meta[name="theme-color"]').content = mau;
  if (NATIVE) NATIVE.setSystemBars(mau, !dam(mau), doc);
}

/* ---------------------------- Hiệu ứng bay nhẹ trên tranh ở tủ sách ---------------------------- */
let bayDang = '';
function hieuUng(loai) {
  const kieu = S.hieuUng === '1' && !matchMedia('(prefers-reduced-motion: reduce)').matches ? loai : '';
  if (kieu === bayDang) return;
  bayDang = kieu;
  const box = $('#bay');
  box.className = 'bay ' + kieu;
  box.innerHTML = kieu ? Array.from({ length: kieu === 'mua' ? 18 : 12 }, (_, i) => {
    const r = n => ((Math.sin((i + 1) * 12.9898 * n) * 43758.5453) % 1 + 1) % 1;
    const dai = kieu === 'mua' ? 0.9 + r(3) * 0.5 : kieu === 'dom' ? 4 + r(3) * 4 : 9 + r(3) * 8;
    return `<i style="left:${Math.round(r(1) * 98)}%;top:${kieu === 'dom' ? Math.round(30 + r(4) * 45) + '%' : ''};--s:${(0.6 + r(2) * 0.7).toFixed(2)};--x:${Math.round(r(5) * 70 - 35)}px;animation-duration:${dai.toFixed(1)}s;animation-delay:-${(r(6) * dai).toFixed(1)}s"></i>`;
  }).join('') : '';
}

/* ---------------------------- Bảng chọn giao diện ---------------------------- */
function moGiaoDien() {
  const box = $('#boList');
  if (!box.children.length) {
    for (const [ten, ds] of NHOM_BO) {
      const h = document.createElement('h3');
      h.textContent = ten;
      const g = document.createElement('div');
      g.className = 'bo-luoi';
      for (const id of ds) {
        const b = document.createElement('button');
        b.className = 'bo';
        b.dataset.bo = id;
        b.innerHTML = `<img loading="lazy" decoding="async" width="180" height="120" alt="" src="${Tranh.url(id, true)}"><span>${esc(BO[id].ten)}</span><small>${esc(BO[id].ngay)}</small>`;
        g.append(b);
      }
      box.append(h, g);
    }
    const [th, ng] = [$('#snThang'), $('#snNgay')];
    th.append(new Option('Tháng', ''), ...Array.from({ length: 12 }, (_, i) => new Option('Tháng ' + (i + 1), i + 1)));
    ng.append(new Option('Ngày', ''), ...Array.from({ length: 31 }, (_, i) => new Option('Ngày ' + (i + 1), i + 1)));
    const luu = () => { S.sinhNhat = th.value && ng.value ? `${th.value}-${ng.value}` : ''; saveSettings(); veBangBo(); toMau(); if (S.sinhNhat) toast(`Đã nhớ sinh nhật ngày ${ng.value} tháng ${th.value}`); };
    th.onchange = ng.onchange = luu;
    box.onclick = e => {
      const b = e.target.closest('.bo');
      if (!b) return;
      S.bo = b.dataset.bo;
      saveSettings(); veBangBo(); applySettings();
      toast(`Đang dùng bộ ${BO[S.bo].ten}` + (banDem() && !dam(BO[S.bo].mau[0]) ? '. Ban đêm app vẫn chuyển sang Đêm ấm' : ''));
    };
    $('#boAuto').onclick = () => {
      S.bo = S.bo === 'auto' ? boHomNay() : 'auto';
      saveSettings(); veBangBo(); applySettings();
    };
    $('#sheetTheme').addEventListener('click', e => {
      const b = e.target.closest('.seg[data-key] button');
      if (!b) return;
      S[b.parentElement.dataset.key] = b.dataset.v;
      saveSettings(); veBangBo(); applySettings();
    });
  }
  veBangBo();
  openSheet('#sheetTheme');
}
function veBangBo() {
  const auto = S.bo === 'auto', nay = boHomNay();
  $('#boAuto').classList.toggle('on', auto);
  $('#boAuto').setAttribute('aria-checked', auto);
  $('#boNay').textContent = auto ? `Hôm nay: ${BO[nay].ten}` : `Đang tắt. Hôm nay hợp với bộ ${BO[nay].ten}`;
  for (const b of $$('#boList .bo')) b.classList.toggle('on', !auto && b.dataset.bo === S.bo);
  for (const seg of $$('#sheetTheme .seg')) for (const b of seg.children) b.classList.toggle('on', S[seg.dataset.key] === b.dataset.v);
  const [t, n] = (S.sinhNhat || '-').split('-');
  $('#snThang').value = t; $('#snNgay').value = n;
}

// Tải dần tranh lớn về máy lúc rảnh, để đổi bộ khi không có mạng vẫn đẹp. Không dùng 4G/5G của khách.
async function napTranh() {
  if (NATIVE || !navigator.onLine || !navigator.serviceWorker?.controller || navigator.connection?.type === 'cellular' || navigator.connection?.saveData) return;
  for (const id of Object.keys(BO)) {
    if (!BO[id].tranh) continue;
    try { const u = Tranh.url(id); if (!(await caches.match(u))) { await fetch(u); await sleep(400); } } catch { return; }
  }
}
