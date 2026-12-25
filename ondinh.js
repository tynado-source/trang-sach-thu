'use strict';

/* =====================================================================
   Giữ app ổn định: sổ ghi lỗi, tự gỡ khi kẹt, kho trong máy, nhắc sao lưu, báo lỗi.
   Nạp ĐẦU TIÊN để bắt được cả lỗi lúc khởi động.
   Sổ ghi lỗi KHÔNG BAO GIỜ chứa khoá API hay tên sách.
   ===================================================================== */

function clean(s) {
  return String(s ?? '')
    .replace(/AIza[\w-]+/g, '[khoá]')
    .replace(/[\w-]{24,}/g, '[…]')
    .replace(/\d{6,}/g, '#')
    .replace(/“[^”]*”/g, '“…”')
    .slice(0, 300);
}

const Log = {
  list: (() => { try { return JSON.parse(localStorage.getItem('tstm-log')) || []; } catch { return []; } })(),
  add(kind, e) {
    const what = clean(e && typeof e === 'object' ? [e.name, e.status, e.reason, e.message].filter(Boolean).join(' ') : e);
    const at = clean((e?.stack || '').split('\n').find(l => /\.js:\d+/.test(l))?.match(/[\w.]+\.js:\d+/)?.[0] || '');
    const last = this.list[this.list.length - 1];
    if (last && last.k === kind && last.w === what && last.a === at) { last.n = (last.n || 1) + 1; last.t = Date.now(); }
    else this.list.push({ t: Date.now(), k: kind, w: what, a: at });
    this.list = this.list.slice(-40);
    try { localStorage.setItem('tstm-log', JSON.stringify(this.list)); } catch { /* */ }
  },
};
{
  const real = console.error.bind(console);
  console.error = (...a) => { try { Log.add('đã xử lý', a.find(x => x instanceof Error || x instanceof DOMException) || a.map(String).join(' ')); } catch { /* */ } real(...a); };
}

// Lỗi lọt lưới: ghi lại, và gỡ màn hình chờ nếu đang che kín app
function unstick(kind, e) {
  if (/ResizeObserver/.test(e?.message || e)) return;
  Log.add(kind, e);
  const box = document.getElementById('loading');
  if (box && !box.hidden) { box.hidden = true; toast('Có trục trặc, app đã tự gỡ. Hãy thử lại lần nữa.', 5000); }
}
window.addEventListener('error', e => unstick('lỗi', e.error || e.message));
window.addEventListener('unhandledrejection', e => unstick('lỗi ngầm', e.reason));

/* ---------------------------- Kho trong máy ---------------------------- */
const isFull = e => e?.name === 'QuotaExceededError';
const niceErr = e => (isFull(e) ? 'máy hết chỗ trống. Hãy xoá bớt ảnh, video hoặc âm thanh của sách đã nghe xong rồi thử lại.' : e.message);

async function storageState() {
  const s = navigator.storage;
  let kept = false, used = 0, free = 0;
  try { kept = !!(await s.persisted()) || !!(await s.persist()); } catch { /* máy không hỗ trợ */ }
  try { const q = await s.estimate(); used = q.usage || 0; free = Math.max(0, (q.quota || 0) - used); } catch { /* */ }
  return { kept, used, free };
}

async function showStore() {
  const { kept, used, free } = await storageState();
  const last = Backup.get().last;
  const days = Math.floor((Date.now() - last) / 86400000);
  $('#storeInfo').innerHTML = (kept
    ? '🛡️ Kho sách đã được <b>khoá giữ</b> trên máy này, trình duyệt không tự dọn.'
    : '⚠️ Trình duyệt <b>chưa chịu khoá giữ</b> kho sách. Hãy cài app lên màn hình chính và sao lưu đều.')
    + (used ? ` Đang dùng ${fmtMB(used)}${free && free < 500 * 1048576 ? `, <b>chỉ còn ${fmtMB(free)}</b>` : ''}.` : '')
    + `<br>Sao lưu gần nhất: <b>${!last ? 'chưa có' : days < 1 ? 'hôm nay' : days + ' ngày trước'}</b>.`;
}

/* ---------------------------- Nhắc sao lưu ---------------------------- */
const DAY = 86400000;
const Backup = {
  get() { try { return { last: 0, snooze: 0, ...JSON.parse(localStorage.getItem('tstm-backup')) }; } catch { return { last: 0, snooze: 0 }; } },
  set(o) { try { localStorage.setItem('tstm-backup', JSON.stringify({ ...this.get(), ...o })); } catch { /* */ } },
  // số ngày chưa sao lưu, 0 = chưa cần nhắc
  due(books) {
    if (!books.length) return 0;
    const { last, snooze } = this.get(), now = Date.now();
    const changed = Math.max(...books.map(b => Math.max(b.addedAt || 0, b.lastRead || 0)));
    if (now < snooze || (last && changed <= last)) return 0;
    const days = Math.floor((now - (last || Math.min(...books.map(b => b.addedAt || now)))) / DAY);
    return days >= 7 ? days : 0;
  },
  remind(books) {
    const days = this.due(books);
    $('#backupCard').hidden = !days;
    if (days) $('#backupDays').textContent = `Đã ${days} ngày chưa sao lưu tủ sách`;
  },
};
function initStable() {
  $('#backupNow').onclick = () => backupLibrary();
  $('#backupLater').onclick = () => { Backup.set({ snooze: Date.now() + 3 * DAY }); $('#backupCard').hidden = true; toast('3 ngày nữa app sẽ nhắc lại'); };
  $('#btnReport').onclick = copyReport;
}

/* ---------------------------- Báo lỗi (không kèm khoá, không kèm tên sách) ---------------------------- */
async function makeReport() {
  const st = await storageState();
  const books = await DB.allBooks().catch(() => []), audio = await DB.allAudioMeta().catch(() => []);
  const when = t => new Date(t).toLocaleString('vi-VN', { hour12: false });
  const keys = Keys.list.map((k, i) => `#${i + 1}: ${k.bad ? 'hỏng' : MODELS.map(m => `${MODEL_NAME[m]} ~${Keys.left(k, m)}`).join(', ')}${k.shared ? ', chung dự án' : ''}`);
  return [
    `BÁO LỖI — Trang Sách AI, bản thương mại ${APP_VER}`,
    `Lúc: ${when(Date.now())}`,
    `Máy: ${navigator.userAgent}`,
    `Màn hình: ${innerWidth}×${innerHeight} · đã cài: ${matchMedia('(display-mode: standalone)').matches ? 'có' : 'chưa'} · mạng: ${navigator.onLine ? 'có' : 'mất'}`,
    `Kho: ${st.kept ? 'đã khoá giữ' : 'chưa khoá giữ'} · dùng ${fmtMB(st.used)} · còn ${fmtMB(st.free)}`,
    `Sách: ${books.length} · đoạn âm thanh: ${audio.length}`,
    `Giọng: ${S.aiVoice}, ${S.accent === 'bac' ? 'miền Bắc' : 'miền Nam'}, ${MODEL_NAME[S.aiModel]}, ${S.chunk} phút, nạp ${S.preload}, tốc độ ${S.rate}`,
    `Giao diện: ${S.bo} (đang ${boDangDung()}), trang ${S.theme}, đêm ${S.dem || 'tắt'} · âm nền ${S.nen || 'tắt'} · câu hay ${S.cauHay ? 'bật' : 'tắt'}`,
    `Khoá (${keys.length}): ${keys.join(' | ') || 'chưa có'}`,
    'Sổ ghi lỗi:',
    ...(Log.list.length ? Log.list.map(l => `- ${when(l.t)} [${l.k}${l.n ? ' ×' + l.n : ''}] ${l.w} ${l.a}`) : ['- trống']),
  ].join('\n');
}
async function copyReport() {
  const text = await makeReport(), box = $('#reportText');
  box.value = text;
  box.hidden = false;
  try { await navigator.clipboard.writeText(text); toast('Đã chép báo lỗi. Hãy dán vào tin nhắn gửi người hỗ trợ.', 5000); }
  catch { box.focus(); box.select(); toast('Hãy giữ tay vào ô chữ rồi chọn Sao chép', 5000); }
}
