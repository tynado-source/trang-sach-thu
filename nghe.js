'use strict';

/* =====================================================================
   Nghe sách bằng giọng Gemini (gói miễn phí)
   - nhiều khoá API, tự chuyển khoá khi hết lượt, đếm lượt theo ngày của Google
   - mỗi lượt gọi đọc một đoạn dài, âm thanh lưu lại nên nghe lại không tốn lượt
   ===================================================================== */

const AI_VOICES = [
  ['Sulafat', 'nữ', 'ấm áp'], ['Achernar', 'nữ', 'dịu dàng'], ['Vindemiatrix', 'nữ', 'hiền hoà'],
  ['Despina', 'nữ', 'mượt mà'], ['Aoede', 'nữ', 'nhẹ nhàng'], ['Callirrhoe', 'nữ', 'thoải mái'],
  ['Kore', 'nữ', 'chắc giọng'], ['Leda', 'nữ', 'trẻ trung'], ['Zephyr', 'nữ', 'tươi sáng'],
  ['Autonoe', 'nữ', 'trong sáng'], ['Erinome', 'nữ', 'trong trẻo'], ['Laomedeia', 'nữ', 'vui tươi'],
  ['Gacrux', 'nữ', 'trưởng thành'], ['Pulcherrima', 'nữ', 'dứt khoát'],
  ['Charon', 'nam', 'mạch lạc'], ['Algieba', 'nam', 'mượt mà'], ['Achird', 'nam', 'thân thiện'],
  ['Umbriel', 'nam', 'thoải mái'], ['Iapetus', 'nam', 'trong trẻo'], ['Sadaltager', 'nam', 'uyên bác'],
  ['Schedar', 'nam', 'đều đặn'], ['Algenib', 'nam', 'trầm khàn'], ['Enceladus', 'nam', 'thì thầm'],
  ['Rasalgethi', 'nam', 'rõ ràng'], ['Zubenelgenubi', 'nam', 'tự nhiên'], ['Orus', 'nam', 'chắc giọng'],
  ['Alnilam', 'nam', 'vững vàng'], ['Puck', 'nam', 'vui vẻ'], ['Fenrir', 'nam', 'hào hứng'], ['Sadachbia', 'nam', 'sôi nổi'],
];
const MODELS = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];
const MODEL_NAME = { 'gemini-3.8-flash-tts': 'Flash', 'gemini-3.8-flash-lite-tts': 'Lite' };
const API = 'https://generativelanguage.googleapis.com/v1beta/';
const CPS = 15.5;            // số chữ đọc được mỗi giây (ước tính)
const GUESS_LIMIT = 10;      // lượt/ngày cho mỗi loại giọng khi Google chưa báo con số thật
const MIN = 60000;
// Hết lượt loại giọng đang dùng thì: 'tiep' = nghe tiếp bằng loại kia, 'cho' = đợi có lượt lại
const models = (first = S.aiModel) => (S.onOut === 'cho' ? [S.aiModel] : [first, ...MODELS.filter(m => m !== first)]);

/* ---------------------------- Ngày của Google (giờ Thái Bình Dương) ---------------------------- */
const ptFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
function ptParts(t) { return Object.fromEntries(ptFmt.formatToParts(t).map(p => [p.type, p.value])); }
function ptDay(t = Date.now()) { const p = ptParts(t); return `${p.year}-${p.month}-${p.day}`; }
function nextReset(t = Date.now()) {
  const p = ptParts(t), day = ptDay(t);
  let r = Math.floor(t / 1000) * 1000 + 86400000 - (p.hour * 3600 + p.minute * 60 + Number(p.second)) * 1000;
  if (ptDay(r) === day) r += 3600000;                 // ngày 25 giờ (đổi giờ mùa đông)
  else if (ptDay(r - 3600000) !== day) r -= 3600000;  // ngày 23 giờ (đổi giờ mùa hè)
  return r;
}
function clockOf(t) {
  const d = new Date(t), now = new Date();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - now.setHours(0, 0, 0, 0)) / 86400000);
  return hm + (days === 0 ? ' hôm nay' : days === 1 ? ' ngày mai' : ` ngày ${d.getDate()}/${d.getMonth() + 1}`);
}
function fmtMin(min) {
  min = Math.round(min);
  if (min < 60) return `${min} phút`;
  return `${Math.floor(min / 60)} giờ${min % 60 ? ` ${min % 60} phút` : ''}`;
}

/* ---------------------------- Danh sách khoá API và đếm lượt ---------------------------- */
const Keys = {
  list: (() => { try { return JSON.parse(localStorage.getItem('tstm-keys')) || []; } catch { return []; } })(),

  save() {
    try { localStorage.setItem('tstm-keys', JSON.stringify(this.list)); } catch { /* */ }
    renderKeys();
  },

  // tình trạng hôm nay của một khoá với một loại giọng
  st(k, model) {
    k.m = k.m || {};
    const day = ptDay();
    let s = k.m[model];
    if (!s || s.d !== day) s = k.m[model] = { d: day, u: 0, l: s?.l || 0, out: 0, cool: 0, strike: 0 };
    return s;
  },
  left(k, model) {
    if (k.bad) return 0;
    const s = this.st(k, model);
    return s.out > Date.now() ? 0 : Math.max(0, (s.l || GUESS_LIMIT) - s.u);
  },
  totalLeft() { return this.list.reduce((n, k) => n + models().reduce((a, m) => a + this.left(k, m), 0), 0); },

  add(text) {
    let n = 0;
    for (const key of String(text || '').split(/[\s,;]+/)) {
      if (!/^[\w.-]{20,}$/.test(key) || this.list.some(k => k.key === key)) continue;
      let i = this.list.length + 1;
      while (this.list.some(k => k.name === 'Key ' + i)) i++;
      const k = { id: 'k' + Date.now().toString(36) + n, name: 'Key ' + i, key, bad: '', m: {} };
      this.list.push(k);
      n++;
      this.check(k);
    }
    if (n) this.save();
    return n;
  },
  remove(id) { this.list = this.list.filter(k => k.id !== id); this.save(); },

  // kiểm tra khoá đúng hay sai, không tốn lượt giọng đọc
  async check(k) {
    k.checking = true;
    try {
      const res = await fetch(API + 'models?pageSize=1', { headers: { 'x-goog-api-key': k.key } });
      if (res.ok) k.bad = '';
      else if ([400, 401, 403].includes(res.status)) k.bad = 'Khoá không đúng hoặc chưa được phép dùng';
    } catch { /* mất mạng: để lần gọi thật kiểm tra */ }
    k.checking = false;
    this.save();
  },

  // Chọn khoá + loại giọng còn dùng được. Chỉ sang loại giọng khác khi mọi khoá của loại ưu tiên đã HẾT LƯỢT;
  // bị Google bảo chờ vài giây thì đợi, vì đổi loại giọng giữa chương dễ làm giọng nghe khác đi.
  pick(avoid, first) {
    if (!this.list.length) return { err: Object.assign(new Error('Thiếu khoá API'), { code: 'nokey' }) };
    if (this.list.every(k => k.bad)) return { err: Object.assign(new Error('Không khoá nào dùng được'), { code: 'badkey' }) };
    const now = Date.now();
    for (const model of models(first)) {
      let wait = Infinity;
      for (const k of this.list) {
        if (k.bad || avoid.has(k.id + model)) continue;
        const s = this.st(k, model);
        if (s.out > now) continue;
        if (s.cool > now) { wait = Math.min(wait, s.cool - now); continue; }
        return { k, model };
      }
      if (wait < Infinity) return { wait };
    }
    return { err: Object.assign(new Error('Hết lượt miễn phí hôm nay'), { code: 'quota' }) };
  },

  used(k, model) {
    const s = this.st(k, model);
    s.u++;
    s.strike = 0;
    if (s.u > (s.l || GUESS_LIMIT)) s.l = s.u;   // Google cho nhiều hơn dự đoán
    this.save();
  },

  // Ghi nhận lỗi. Trả về true nếu nên thử tiếp bằng khoá / loại giọng khác.
  fail(k, model, e) {
    const s = this.st(k, model), now = Date.now();
    if (e.status === 429) {
      const wait = (e.retryAfter || 0) * 1000;
      const daily = e.reason === 'quota_exceeded' || /per.?day/i.test(e.raw) || wait > 10 * MIN;
      if (daily) {
        if (e.limit >= 0) s.l = e.limit;
        // chưa dùng lượt nào mà đã hết, trong khi khoá khác cũng hết -> nhiều khả năng chung một dự án Google
        k.shared = s.u === 0 && this.list.some(o => o !== k && !o.bad && this.st(o, model).out > now);
        s.out = wait > 10 * MIN ? Math.min(now + wait, nextReset(now)) : nextReset(now);
      } else if (++s.strike >= 4) {
        s.strike = 0;
        s.out = Math.min(now + 60 * MIN, nextReset(now));
      } else s.cool = now + Math.max(wait, 20000 * s.strike) + 500;
      this.save();
      return true;
    }
    if ([401, 403].includes(e.status) || (e.status === 400 && /api.?key/i.test(e.raw))) {
      k.bad = e.status === 403 ? 'Google không cho khoá này dùng giọng đọc' : 'Khoá không đúng hoặc đã bị xoá';
      this.save();
      return true;
    }
    if (e.status === 404) { s.out = nextReset(now); this.save(); return true; }
    return false;
  },
};

/* ---------------------------- Gọi Gemini ---------------------------- */
// thời gian Google yêu cầu chờ (giây), lấy từ "retry in 8h17s" hoặc RetryInfo
function retryAfterSec(err) {
  const d = err?.details?.find?.(x => /RetryInfo/.test(x['@type'] || ''))?.retryDelay;
  if (d) return parseFloat(d) || 0;
  const m = String(err?.message || '').match(/retry in\s+((\d+)h)?((\d+)m(?!s))?([\d.]+)?(m?s)?/i);
  if (!m) return 0;
  const sec = (parseFloat(m[5]) || 0) / (m[6] === 'ms' ? 1000 : 1);
  return (Number(m[2]) || 0) * 3600 + (Number(m[4]) || 0) * 60 + sec;
}

function findAudio(obj) {
  if (!obj || typeof obj !== 'object') return null;
  if (typeof obj.data === 'string' && obj.data.length > 100 && (obj.type === 'audio' || /audio/.test(obj.mime_type || obj.mimeType || ''))) return obj;
  if (obj.inlineData || obj.inline_data) return findAudio({ type: 'audio', ...(obj.inlineData || obj.inline_data) });
  let found = null;
  for (const v of Object.values(obj)) { const r = findAudio(v); if (r) found = r; }
  return found;
}

async function geminiCall(text, key, model, voice, style) {
  let signal;
  if (AbortSignal.timeout) signal = AbortSignal.timeout(5 * MIN);
  else { const c = new AbortController(); setTimeout(() => c.abort(), 5 * MIN); signal = c.signal; }
  const res = await fetch(API + 'interactions', {
    signal,
    method: 'POST',
    headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      // dấu < > bị Gemini hiểu là lệnh (vd <laugh>) nên bỏ khỏi chữ trong sách
      input: [{ type: 'user_input', content: [{ type: 'text', text: text.replace(/[<>]/g, ' '), annotations: [{ type: 'speech_metadata', style }] }] }],
      response_format: { type: 'audio' },
      generation_config: { speech_config: [{ voice }] },
    }),
  });
  let data = null;
  try { data = await res.json(); } catch (e) { if (e.name === 'TimeoutError' || e.name === 'AbortError' || e.name === 'TypeError') throw e; }
  if (Array.isArray(data)) data = data[data.length - 1];
  if (!res.ok || data?.error) {
    const err = data?.error || {};
    const raw = JSON.stringify(err);
    const lim = raw.match(/"quotaValue":\s*"?(\d+)/) || raw.match(/limit:\s*(\d+)/i);
    throw Object.assign(new Error(err.message || 'HTTP ' + res.status), {
      status: res.ok ? (Number(err.code) || (/quota|rate_limit|too_many/.test(err.code) ? 429 : 500)) : res.status,
      reason: String(err.code || err.status || ''), raw,
      retryAfter: retryAfterSec(err) || Number(res.headers.get('retry-after')) || 0,
      limit: lim ? Number(lim[1]) : -1,
    });
  }
  const audio = findAudio(data);
  if (!audio) throw Object.assign(new Error('Gemini không trả về âm thanh'), { status: 500, raw: '' });
  const bin = atob(audio.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, mime: (audio.mime_type || audio.mimeType || 'audio/wav').toLowerCase() };
}

/* ---------------------------- Nén âm thanh ---------------------------- */
function readPcm(bytes, mime) {
  if (/l16|pcm/.test(mime)) return { from: 0, len: bytes.length, rate: Number((mime.match(/rate=(\d+)/) || [])[1]) || 24000 };
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = o => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  if (bytes.length < 44 || tag(0) !== 'RIFF') return null;
  let rate = 0;
  for (let o = 12; o + 8 <= bytes.length;) {
    const size = dv.getUint32(o + 4, true);
    if (tag(o) === 'fmt ') {
      if (dv.getUint16(o + 8, true) !== 1 || dv.getUint16(o + 10, true) !== 1 || dv.getUint16(o + 22, true) !== 16) return null;
      rate = dv.getUint32(o + 12, true);
    }
    if (tag(o) === 'data') return rate ? { from: o + 8, len: Math.min(size, bytes.length - o - 8), rate } : null;
    o += 8 + size + (size & 1);
  }
  return null;
}

function pcmToWav(pcm, rate) {
  const h = new DataView(new ArrayBuffer(44));
  const str = (o, s) => { for (let i = 0; i < s.length; i++) h.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); h.setUint32(4, 36 + pcm.length, true); str(8, 'WAVE'); str(12, 'fmt ');
  h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
  h.setUint32(24, rate, true); h.setUint32(28, rate * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true);
  str(36, 'data'); h.setUint32(40, pcm.length, true);
  return new Blob([h.buffer, pcm], { type: 'audio/wav' });
}

// WAV thô (~170 MB/giờ) -> Ogg Opus (~14 MB/giờ). Máy không hỗ trợ thì trả về null.
async function pcmToOgg(pcm, rate) {
  if (!window.AudioEncoder || !window.AudioData || !new Audio().canPlayType('audio/ogg; codecs=opus')) return null;
  const cfg = { codec: 'opus', sampleRate: rate, numberOfChannels: 1, bitrate: 32000 };
  if (!(await AudioEncoder.isConfigSupported(cfg)).supported) return null;
  const packets = [];
  let head = null, failed = null;
  const enc = new AudioEncoder({
    output(c, meta) {
      const b = new Uint8Array(c.byteLength);
      c.copyTo(b);
      packets.push([b, Math.round((c.duration || 20000) * 0.048)]);
      const d = meta?.decoderConfig?.description;
      if (d && !head) head = new Uint8Array(ArrayBuffer.isView(d) ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d.slice(0));
    },
    error(e) { failed = e; },
  });
  enc.configure(cfg);
  const total = pcm.length >> 1;
  for (let o = 0; o < total; o += rate) {
    const n = Math.min(rate, total - o);
    const data = new AudioData({ format: 's16', sampleRate: rate, numberOfFrames: n, numberOfChannels: 1, timestamp: Math.round(o / rate * 1e6), data: pcm.slice(o * 2, (o + n) * 2) });
    enc.encode(data);
    data.close();
  }
  await enc.flush();
  enc.close();
  if (failed || !packets.length) return null;

  const ascii = s => Uint8Array.from(s, c => c.charCodeAt(0));
  if (!head || String.fromCharCode(...head.slice(0, 8)) !== 'OpusHead') {
    head = new Uint8Array(19);
    head.set(ascii('OpusHead'));
    head.set([1, 1, 0x38, 0x01], 8);   // phiên bản, 1 kênh, bỏ 312 mẫu đầu
    new DataView(head.buffer).setUint32(12, rate, true);
  }
  const skip = head[10] | head[11] << 8;
  const tags = new Uint8Array(8 + 4 + 9 + 4);
  tags.set(ascii('OpusTags'));
  tags[8] = 9;
  tags.set(ascii('TrangSach'), 12);

  const pages = [];
  const page = (list, granule, flags) => {
    const lace = [];
    for (const p of list) { let n = p.length; while (n >= 255) { lace.push(255); n -= 255; } lace.push(n); }
    const out = new Uint8Array(27 + lace.length + list.reduce((s, p) => s + p.length, 0));
    const dv = new DataView(out.buffer);
    out.set(ascii('OggS'));
    out[5] = flags;
    dv.setUint32(6, granule % 4294967296, true);
    dv.setUint32(10, Math.floor(granule / 4294967296), true);
    dv.setUint32(14, 0x54534148, true);
    dv.setUint32(18, pages.length, true);
    out[26] = lace.length;
    out.set(lace, 27);
    let o = 27 + lace.length;
    for (const p of list) { out.set(p, o); o += p.length; }
    dv.setUint32(22, oggCrc(out), true);
    pages.push(out);
  };
  page([head], 0, 2);
  page([tags], 0, 0);
  const end = skip + Math.round(total * 48000 / rate);
  let g = 0;
  for (let i = 0; i < packets.length; i += 50) {
    const part = packets.slice(i, i + 50);
    g += part.reduce((s, p) => s + p[1], 0);
    const last = i + 50 >= packets.length;
    page(part.map(p => p[0]), last ? Math.min(g, end) : g, last ? 4 : 0);
  }
  return new Blob(pages, { type: 'audio/ogg' });
}

async function packAudio({ bytes, mime }) {
  const p = readPcm(bytes, mime);
  if (!p) return { blob: new Blob([bytes], { type: mime.startsWith('audio/') ? mime.split(';')[0] : 'audio/wav' }), dur: 0 };
  const pcm = bytes.subarray(p.from, p.from + (p.len & ~1));
  const dur = pcm.length / 2 / p.rate;
  let blob = null;
  try { blob = await Promise.race([pcmToOgg(pcm, p.rate), sleep(90000).then(() => null)]); } catch (e) { console.warn('Không nén được âm thanh', e); }
  return { blob: blob || pcmToWav(pcm, p.rate), dur };
}

/* ---------------------------- Tạo giọng cho một đoạn ---------------------------- */
// Đoạn 8 phút bị lỗi thì tạm đọc vài đoạn ngắn rồi TỰ QUAY LẠI 8 phút; lỗi lại thì lần sau tạm lâu hơn một chút.
const Short = { left: 0, next: 2 };
const isBig = () => S.chunk !== '4' && !Short.left;
const replan = msg => Object.assign(new Error(msg), { code: 'replan' });
const offline = e => !e.status && !e.code && (e.name === 'TypeError' || e.name === 'TimeoutError' || e.name === 'AbortError');
// e.code của DOMException là số, chỉ mã chữ do app đặt mới có ý nghĩa
const codeOf = e => (typeof e?.code === 'string' ? e.code : '');

// first: loại giọng nên giữ. fixed: đoạn phải giữ nguyên độ dài (nút “Tạo lại đoạn này”)
async function synth(text, voice, style, { first, fixed } = {}) {
  const big = text.length > 4400;
  const avoid = new Set();
  let bad = 0, last = null;
  const shrink = () => {
    Short.left = Short.next;
    Short.next = Math.min(16, Short.next * 2);
    Log.add('nghe', 'đoạn 8 phút lỗi, tạm đọc đoạn ngắn: ' + (last?.status || last?.name || ''));
    toast('Đoạn 8 phút đang lỗi, app tạm đọc đoạn ngắn rồi tự quay lại 8 phút', 5000);
    if (openSheetEl?.id === 'sheetTts') fillAiUI();
    return replan('Đổi sang đoạn ngắn');
  };
  for (;;) {
    const got = Keys.pick(avoid, first);
    if (got.err) throw last && avoid.size && codeOf(got.err) === 'quota' ? last : got.err;
    if (got.wait) { await sleep(Math.min(got.wait, MIN) + 200); continue; }
    const { k, model } = got;
    try {
      const raw = await geminiCall(text, k.key, model, voice, style);
      Keys.used(k, model);
      const a = await packAudio(raw);
      if (a.dur && a.dur < text.length / CPS * 0.5) throw Object.assign(new Error('Âm thanh Gemini trả về bị cụt'), { code: 'short', status: 500, raw: '' });
      if (big) Short.next = 2; else if (Short.left) Short.left--;
      return { ...a, model };
    } catch (e) {
      last = e;
      if (!e.status) {
        if (e.name === 'TimeoutError' || e.name === 'AbortError') { Keys.used(k, model); if (big && !fixed) throw shrink(); }
        throw e;
      }
      if (Keys.fail(k, model, e)) continue;
      const busy = e.status === 503 || e.status === 529;   // máy chủ quá tải: không phải tại đoạn dài
      if (big && !fixed && (codeOf(e) === 'short' || e.status === 400 || e.status === 413)) throw shrink();
      bad++;
      if (big && !fixed && !busy && bad >= 2) throw shrink();
      if (bad >= 5 || (fixed && codeOf(e) === 'short')) throw e;
      if (bad >= 3 || e.status === 400) avoid.add(k.id + model);
      await sleep(2000 * bad);
    }
  }
}

/* ---------------------------- Chia sách thành câu và đoạn ---------------------------- */
function splitUnits(root) {
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: n => n.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
  });
  const BLOCK = 'p,h1,h2,h3,h4,h5,h6,li,blockquote,dd,dt,td,th,figcaption,pre,div,section';
  const blocks = [];
  let n, cur = null;
  while ((n = walker.nextNode())) {
    if (n.parentElement.closest('sup, rt')) continue;
    const blk = n.parentElement.closest(BLOCK) || root;
    if (!cur || cur.el !== blk) { cur = { el: blk, nodes: [] }; blocks.push(cur); }
    cur.nodes.push(n);
  }
  const units = [];
  for (const b of blocks) {
    let text = '';
    const map = [];
    for (const node of b.nodes) { map.push({ node, start: text.length }); text += node.nodeValue; }
    const at = off => { let i = map.length - 1; while (i > 0 && map[i].start > off) i--; return [map[i].node, Math.min(off - map[i].start, map[i].node.nodeValue.length)]; };
    const re = /[^.!?…。]+(?:[.!?…。]+["”’»)\]]*|$)/g;
    let m;
    while ((m = re.exec(text))) {
      if (!m[0]) { re.lastIndex++; continue; }
      for (const piece of chunkSentence(m[0], m.index)) {
        const s = piece.text.trim();
        if (!s || !/[\p{L}\p{N}]/u.test(s)) continue;
        const from = piece.start + piece.text.length - piece.text.trimStart().length;
        const range = doc.createRange();
        try { range.setStart(...at(from)); range.setEnd(...at(from + s.length)); } catch { continue; }
        units.push({ text: s, range, el: b.el });
      }
    }
  }
  return units;
}

// Các câu của một chương. Chương chưa mở thì tách từ bản HTML, không cần hiện lên màn hình.
const unitCache = new Map();
function unitsOf(ch) {
  if (TTS.unitsCh === ch && TTS.units.length) return TTS.units;
  const id = R.rec.id + '#' + ch;
  if (!unitCache.has(id)) {
    const root = document.implementation.createHTMLDocument('').createElement('div');
    root.innerHTML = R.book.chapters[ch].html;
    unitCache.set(id, splitUnits(root));
    if (unitCache.size > 4) unitCache.delete(unitCache.keys().next().value);
  }
  return unitCache.get(id);
}

function chunkText(units, s, e) {
  let text = '';
  const pos = [];
  for (let k = s; k < e; k++) {
    if (k > s) text += units[k].el === units[k - 1].el ? ' ' : '\n\n';
    pos.push(text.length);
    text += units[k].text;
  }
  return { text, pos };
}

// Vùng miền do nút Miền Nam / Miền Bắc quyết định. Câu dặn riêng có nhắc vùng miền thì bỏ ý đó đi,
// hai lời dặn trái nhau là lý do giọng bị lạc.
const REGION = /miền\s*(bắc|nam|trung|tây)|hà\s*nội|sài\s*gòn|bắc\s*bộ|nam\s*bộ|trung\s*bộ|giọng\s*(bắc|huế|trung)/i;
function noRegion(t) {
  if (!REGION.test(t)) return t;
  return t.split(/[.;,\n]+/).map(x => x.trim()).filter(x => x && !REGION.test(x)).join('; ') || AI_STYLE;
}
const fullStyle = () => `${ACCENTS[S.accent] || ACCENTS.nam} ${noRegion(S.aiStyle)}`;
const voiceSig = () => `${S.aiVoice}|${fullStyle()}`;
const audioKey = text => sha256(voiceSig() + '\u0001' + text);
const pending = new Map();      // đoạn đang được tạo
const verified = new Set();
// Máy hết chỗ thì giữ tạm vài đoạn mới nhất trong bộ nhớ, để không phải gọi Google tạo lại cùng một đoạn
const unsaved = new Map();
const Full = { on: false, told: false };
async function keepAudio(meta, blob) {
  try {
    await DB.putAudio(meta.key, blob);
    await DB.putAudioMeta(meta);
    unsaved.delete(meta.key);
    Full.on = false;
    return true;
  } catch (e) {
    console.error(e);
    await DB.delAudio(meta.key).catch(() => {});
    unsaved.set(meta.key, { ...meta, blob });
    while (unsaved.size > 3) unsaved.delete(unsaved.keys().next().value);
    Full.on = true;
    if (!Full.told) { Full.told = true; toast('Máy hết chỗ trống: vẫn nghe tiếp được nhưng phần mới không được lưu lại', 7000); }
    return false;
  }
}
// Loại giọng của đoạn liền trước trong chương, để cả chương nghe một giọng
async function chapterModel(rec, ch, s, v) {
  const before = [...await DB.allAudioMeta(), ...unsaved.values()]
    .filter(m => m.book === rec.id && m.ch === ch && m.v === v && m.e <= s && m.want === S.aiModel && MODELS.includes(m.model))
    .sort((a, b) => b.e - a.e)[0];
  return before?.model || S.aiModel;
}

// Những đoạn của chương đã có âm thanh (đã lưu, hoặc đang tạo) với giọng hiện tại
async function readyChunks(rec, ch, units) {
  const v = voiceSig(), out = [];
  for (const m of await DB.allAudioMeta()) {
    if (m.v !== v || m.ch !== ch || m.s == null || m.e > units.length) continue;
    if (m.book !== rec.id && m.bookTitle !== rec.title) continue;
    const tag = m.key + rec.id;
    if (!verified.has(tag)) {
      if (await audioKey(chunkText(units, m.s, m.e).text) !== m.key) continue;
      // sách đã xoá rồi thêm lại: nhận lại âm thanh cũ
      if (m.book !== rec.id && !(await DB.getBook(m.book))) await DB.putAudioMeta({ ...m, book: rec.id });
      verified.add(tag);
    }
    out.push({ s: m.s, e: m.e, key: m.key, model: m.model });
  }
  for (const m of unsaved.values()) if (m.book === rec.id && m.ch === ch && m.v === v) out.push({ s: m.s, e: m.e, key: m.key, model: m.model });
  for (const p of pending.values()) if (p.book === rec.id && p.ch === ch && p.v === v) out.push({ s: p.s, e: p.e, job: p.job });
  return out;
}

// Đoạn chứa câu i: dùng lại đoạn đã có, không thì cắt đoạn mới dài nhất có thể
function planChunk(units, ready, i) {
  const hit = ready.filter(c => c.s <= i && i < c.e).sort((a, b) => (b.s === i) - (a.s === i) || b.e - a.e)[0];
  if (hit) return hit;
  const stop = Math.min(units.length, ...ready.filter(c => c.s > i).map(c => c.s));
  const [soft, hard] = isBig() ? [6000, 7600] : [3000, 3800];
  let total = 0;
  for (let k = i; k < stop; k++) total += units[k].text.length;
  if (total <= hard * 1.15) return { s: i, e: stop };   // phần đuôi ngắn thì gộp luôn, khỏi mất thêm một lượt
  let len = 0;
  for (let k = i; k < stop; k++) {
    len += units[k].text.length;
    const blockEnd = k + 1 >= stop || units[k + 1].el !== units[k].el;
    if ((len >= soft && blockEnd) || len >= hard) return { s: i, e: k + 1 };
  }
  return { s: i, e: stop };
}

// Âm thanh của một đoạn: { blob, saved }
async function chunkAudio(rec, ch, chTitle, units, c) {
  if (c.job) return c.job;
  if (c.key) {
    const blob = unsaved.get(c.key)?.blob || await DB.getAudio(c.key).catch(() => null);
    if (blob) return { blob, saved: true, model: c.model, key: c.key };
    await DB.delAudioMeta(c.key);
  }
  const v = voiceSig(), voice = S.aiVoice, style = fullStyle();
  const id = [rec.id, ch, c.s, c.e, v].join('|');
  if (pending.has(id)) return pending.get(id).job;
  const { text } = chunkText(units, c.s, c.e);
  const job = (async () => {
    const key = await audioKey(text);
    const want = S.aiModel;
    const a = await synth(text, voice, style, { first: await chapterModel(rec, ch, c.s, v) });
    const saved = await keepAudio({ key, book: rec.id, bookTitle: rec.title, ch, chTitle, s: c.s, e: c.e, v, want, model: a.model, dur: a.dur, size: a.blob.size, type: a.blob.type, t: Date.now() }, a.blob);
    return { blob: a.blob, saved, model: a.model, key };
  })();
  pending.set(id, { book: rec.id, ch, s: c.s, e: c.e, v, job });
  job.catch(() => {}).then(() => pending.delete(id));
  return job;
}

/* ---------------------------- Phát ---------------------------- */
const NET_WAIT = [5, 10, 20, 40, ...Array(16).fill(60)];   // mất mạng / Google bận: tự thử lại khoảng 17 phút
const TTS = {
  playing: false, units: [], unitsCh: -1, ui: 0, token: 0, cur: null, wake: null, sleepTimer: 0, netTry: 0, jumped: false,
  working: 0, still: 0, okTicks: 0, fixes: 0, lastT: -1, hush: false, sysPaused: false, last: null, badKey: '', redoing: false,

  // Thẻ phát tiếng dùng chung. Theo dõi cả lúc điện thoại tự dừng tiếng (có cuộc gọi, app khác phát nhạc).
  player() {
    if (this.audio) return this.audio;
    const a = this.audio = new Audio();
    a.addEventListener('pause', () => {
      if (this.hush) { this.hush = false; return; }
      if (!this.playing || a.ended || !this.audioUrl) return;
      Log.add('nghe', 'điện thoại tự dừng tiếng');
      this.playing = false;
      this.aiPaused = this.sysPaused = true;
      this.rememberSpot();
      this.updateUI();
    });
    a.addEventListener('play', () => {
      if (!this.sysPaused || !this.aiPaused) return;
      this.sysPaused = this.aiPaused = false;   // hết cuộc gọi, điện thoại cho phát lại
      this.playing = true;
      this.updateUI();
    });
    return a;
  },
  silence() { const a = this.audio; if (a && !a.paused) { this.hush = true; a.pause(); } },

  // Cứ 5 giây xem tiếng có thật sự đang chạy không; kẹt khoảng 15 giây thì tự phát lại từ câu đang nghe
  watch() {
    const a = this.audio;
    if (!this.playing || !a || !this.audioUrl) { this.still = 0; return; }
    if (!a.paused && a.currentTime !== this.lastT) {
      this.lastT = a.currentTime;
      this.still = 0;
      if (++this.okTicks > 12) this.fixes = 0;
      return;
    }
    if (a.paused && this.working) { this.still = 0; return; }   // đang tạo giọng hoặc đang chờ mạng
    if (++this.still < 3) return;
    this.still = this.okTicks = 0;
    Log.add('nghe', `tiếng bị kẹt, tự phát lại lần ${++this.fixes}`);
    if (this.fixes > 3) { this.fixes = 0; this.pause(); toast('Tiếng bị kẹt, hãy bấm Phát để nghe tiếp', 6000); return; }
    if (a.ended && this.cur?.ch === R.ch && this.ui < this.cur.e) this.ui = this.cur.e;
    this.halt();
    this.speak();
  },

  // Chia chương đang mở thành từng câu, nhớ vị trí (trang) của mỗi câu
  prepare() {
    const saved = contentEl.style.transform;
    const units = splitUnits(contentEl);
    const cr = contentEl.getBoundingClientRect();
    for (const u of units) {
      const r = u.range.getClientRects()[0] || u.range.getBoundingClientRect();
      u.page = clamp(Math.floor((r.left - cr.left + 2) / R.step), 0, R.pages - 1);
    }
    contentEl.style.transform = saved;
    this.units = units;
    this.unitsCh = R.ch;
  },

  startIndexForPage() {
    const i = this.units.findIndex(u => u.page >= R.page);
    return i < 0 ? this.units.length : i;
  },

  // Safari / Chrome chỉ cho phát tiếng ngay lúc bấm; giọng đọc thì vài phút sau mới có.
  // Phát một tiếng im lặng ngay khi bấm để thẻ âm thanh này được phép phát về sau.
  unlockAudio() {
    if (NATIVE || this.audio) return;
    const a = this.player();
    a.src = URL.createObjectURL(pcmToWav(new Uint8Array(4800), 24000));
    a.play().catch(() => {});
  },

  async start() {
    this.unlockAudio();
    if (!Keys.list.length) { toast('Cần có khoá Gemini trước, chỉ làm một lần'); $('#keyResult').textContent = ''; openSheet('#sheetKey'); return; }
    if (testAudio) testAudio.pause();
    if (await Ke.batDau()) return;   // lần đầu trong ngày: nhắc câu hay lần trước rồi mới vào sách
    if (R.busy) await sleep(650);
    if (!R.book || this.playing) return;
    this.playing = true;
    this.sysPaused = false;
    this.mediaActive = true;
    this.lockScreen();
    this.updateUI();
    // tiếp tục đoạn âm thanh đang dừng dở
    if (this.aiPaused && this.unitsCh === R.ch && this.units[this.ui]?.page === R.page) {
      this.aiPaused = false;
      try { await this.audio.play(); Pre.kick(); return; } catch { /* phát lại từ câu đang nghe */ }
    }
    this.aiPaused = false;
    this.ready();
    this.speak();
  },

  // bảo đảm có danh sách câu của trang đang mở
  ready() {
    if (this.unitsCh === R.ch && this.units.length && this.units[this.ui]?.page === R.page) return;
    this.prepare();
    this.ui = this.resumeIndex();
  },

  // câu bắt đầu đọc: chỗ đang nghe dở (nếu vẫn ở trang đó), không thì câu đầu trang
  resumeIndex() {
    try {
      const p = JSON.parse(localStorage.getItem('tstm-listen') || 'null');
      if (p && p.book === R.rec?.id && p.ch === R.ch && this.units[p.ui]?.page === R.page) return p.ui;
    } catch { /* */ }
    return this.startIndexForPage();
  },
  rememberSpot() {
    try { if (R.rec) localStorage.setItem('tstm-listen', JSON.stringify({ book: R.rec.id, ch: R.ch, ui: this.ui })); } catch { /* */ }
  },

  halt() {
    this.token++;
    this.silence();
    this.aiPaused = this.sysPaused = false;
    this.setLoading(false);
  },

  restartFromPage() {
    if (!this.playing) return;
    this.halt();
    this.jumped = true;
    setTimeout(() => { if (!this.playing) return; this.prepare(); this.ui = this.startIndexForPage(); this.speak(); }, 120);
  },

  dangPhat() { return this.playing || Ke.tt === 'phat'; },

  pause() {
    if (Ke.tt) { Ke.dung(); return; }
    const mid = this.audio && this.audioUrl && !this.audio.paused;   // audioUrl chỉ có khi là giọng đọc thật, không phải tiếng im lặng mở khoá
    this.playing = false;
    this.rememberSpot();
    if (mid) { this.silence(); this.aiPaused = true; }
    else this.halt();
    this.setLoading(false);
    this.unlockScreen();
    this.updateUI();
  },

  stop() {
    Ke.thoi();
    if (this.playing) this.pause();
    this.halt();
    Pre.stop();
    this.mediaActive = false;
    if (NATIVE && NATIVE.mediaStop) NATIVE.mediaStop();
    else if ('mediaSession' in navigator) { navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = 'none'; }
    this.mediaCh = -1;
    this.clearHighlight();
    this.units = [];
    this.unitsCh = -1;
    this.cur = this.last = null;
    unitCache.clear();
    Hen.dat('0');
    this.updateMini();
  },

  // còn đang nghe hoặc mới tạm dừng: về tủ sách vẫn giữ để chạm một lần là nghe tiếp
  dangNghe() { return !!R.book && this.mediaActive && (this.playing || this.aiPaused || !!Ke.tt); },

  // ảnh hiện ra làm số trang đổi: tính lại trang của từng câu, không đụng tới tiếng đang phát
  trangLai() {
    const cr = contentEl.getBoundingClientRect();
    for (const u of this.units) { const r = u.range.getClientRects()[0] || u.range.getBoundingClientRect(); u.page = clamp(Math.floor((r.left - cr.left + 2) / R.step), 0, R.pages - 1); }
  },

  skip(d) {
    if (!this.units.length) { this.prepare(); this.ui = this.startIndexForPage(); }
    this.ui = clamp(this.ui + d, 0, Math.max(0, this.units.length - 1));
    if (this.playing) { this.halt(); this.jumped = true; setTimeout(() => this.speak(), 80); }
    else {
      this.aiPaused = false;
      const u = this.units[this.ui];
      if (u && u.page !== R.page) show(R.ch, u.page);
      this.highlight(u);
      this.rememberSpot();
      this.updateUI();
    }
  },

  // hiện câu đang đọc: tô sáng + lật trang nếu cần
  follow(u) {
    if (u.page !== R.page && !R.busy) {
      if (u.page === R.page + 1 && !khuat()) turnPage(1, true); else show(R.ch, u.page);
    }
    this.highlight(u);
  },

  // hết chương -> sang chương sau rồi đọc tiếp
  nextChapter() {
    if (R.ch >= R.book.chapters.length - 1) { show(R.ch, 'last'); saveProgress(); this.stop(); toast('Bạn đã nghe hết cuốn sách 🎉', 5000); return; }
    if (Hen.chuong && !R.book.chapters[R.ch + 1].tiep) { show(R.ch + 1, 0); this.halt(); this.units = []; this.unitsCh = -1; this.ui = 0; this.pause(); Hen.dat('0'); Ke.sapNgu(); toast('Đã hết chương, app dừng như bạn hẹn', 5000); return; }
    const go = () => { if (!this.playing) return; this.prepare(); this.ui = 0; this.speak(); };
    // màn hình tắt: Android hoãn các bộ hẹn giờ, nên chuyển chương ngay lập tức
    if (khuat()) { show(R.ch + 1, 0); go(); return; }
    if (R.busy) { setTimeout(() => this.speak(), 300); return; }
    if (R.page === R.pages - 1 && S.anim !== 'none') turnPage(1, true); else show(R.ch + 1, 0);
    setTimeout(go, S.anim === 'none' ? 50 : 700);
  },

  async speak() {
    this.working++;
    try { await this.speakNow(); }
    catch (e) {
      console.error(e);
      if (this.playing) { this.pause(); toast(showAiError(e), 5000); }
    } finally { this.working--; }
  },

  async speakNow() {
    if (!this.playing || !R.book) return;
    if (this.ui >= this.units.length) { this.nextChapter(); return; }
    if (this.mediaCh !== R.ch) { this.mediaCh = R.ch; this.updateMedia(); }
    const token = ++this.token;
    const live = () => token === this.token && this.playing;
    const rec = R.rec, ch = R.ch, units = this.units, title = R.book.chapters[ch].title;
    this.follow(units[this.ui]);
    let c, got, tick = 0;
    try {
      c = planChunk(units, await readyChunks(rec, ch, units), this.ui);
      if (!live()) return;
      if (!c.key) {
        this.setLoading(true);
        // vừa lật trang / tua: đợi người đọc dừng hẳn rồi mới gọi, khỏi phí lượt
        if (this.jumped && !c.job) {
          await sleep(1200);
          if (!live()) return;
          c = planChunk(units, await readyChunks(rec, ch, units), this.ui);
          if (!live()) return;
        }
        const t0 = Date.now();
        const say = () => { if (live()) $('#ttsStatus').textContent = `Đang tạo giọng đọc… ${Math.round((Date.now() - t0) / 1000)} giây (đoạn dài có thể mất vài phút)`; };
        say();
        tick = setInterval(say, 1000);
      }
      this.jumped = false;
      got = await chunkAudio(rec, ch, title, units, c);
    } catch (e) {
      if (live()) await this.failed(e);
      return;
    } finally { clearInterval(tick); }
    if (!live()) return;
    this.setLoading(false);
    this.netTry = 0;
    clearAiError();

    const { text, pos } = chunkText(units, c.s, c.e);
    const seekTo = this.ui > c.s ? pos[this.ui - c.s] / text.length : 0;
    this.cur = { ch, s: c.s, e: c.e };
    $('#ttsRedo').hidden = this.redoing;
    this.tellModel(rec.id, got.model);
    const a = this.player();
    if (this.audioUrl) URL.revokeObjectURL(this.audioUrl);
    this.audioUrl = a.src = URL.createObjectURL(got.blob);
    a.playbackRate = Number(S.rate) || 1;
    a.preservesPitch = true;
    let seeking = seekTo > 0, lastSave = 0, lastKick = Date.now();
    a.onloadedmetadata = () => { if (!seeking) return; if (isFinite(a.duration)) a.currentTime = seekTo * a.duration; else seeking = false; };
    a.onseeked = () => { seeking = false; };
    a.ontimeupdate = () => {
      if (token !== this.token || !a.duration || seeking) return;
      const now = Date.now();
      if (now - lastSave > 5000) { lastSave = now; this.rememberSpot(); Ke.nghe(); }
      Dem.nghe(a);
      Hen.xem();
      if (now - lastKick > MIN) { lastKick = now; Pre.kick(); }
      const at = (a.currentTime / a.duration) * text.length;
      let k = 0;
      while (k + 1 < pos.length && pos[k + 1] <= at) k++;
      if (c.s + k !== this.ui) { this.ui = c.s + k; this.follow(units[this.ui]); }
      const con = (units.length - this.ui) / units.length * R.book.chapters[ch].weight / CPS / 60 / (Number(S.rate) || 1);
      const chu = `Câu ${this.ui + 1}/${units.length} · còn khoảng ${fmtMin(Math.max(1, con))}${got.model && got.model !== S.aiModel ? ` · giọng ${MODEL_NAME[got.model]}` : ''}`;
      if ($('#ttsStatus').textContent !== chu) $('#ttsStatus').textContent = chu;
    };
    a.onended = () => { if (!live()) return; if (c.e >= units.length) CauHay.hetChuong(rec, ch); this.ui = c.e; this.badKey = ''; this.speak(); };
    a.onerror = () => {
      if (!live()) return;
      // lần đầu: lấy lại từ kho rồi phát lại; vẫn hỏng thì chỉ cách sửa
      if (this.badKey !== got.key) { this.badKey = got.key; Log.add('nghe', 'âm thanh không phát được, thử lại'); this.halt(); this.speak(); return; }
      this.badKey = '';
      this.pause();
      this.aiPaused = false;
      this.audioUrl = null;
      toast(showAiError({ code: 'hong', message: 'media ' + (a.error?.code || '') }), 5000);
    };
    try { await a.play(); }
    catch (e) {
      // NotSupportedError: file hỏng, để onerror ở trên lo. AbortError: vừa bấm dừng, có thể đã bấm phát lại rồi
      if (live() && e.name !== 'NotSupportedError' && e.name !== 'AbortError') { this.pause(); toast('Hãy bấm nút Phát để nghe'); }
      return;
    }
    Pre.kick();
  },

  async failed(e) {
    if (codeOf(e) === 'replan') { this.speak(); return; }
    // mất mạng hoặc Google đang bận: tự thử lại để không đứng giữa đêm
    const busy = e.status >= 500 && codeOf(e) !== 'short';
    if ((offline(e) || busy) && this.netTry < NET_WAIT.length) {
      const token = this.token, sec = NET_WAIT[this.netTry++];
      Log.add('nghe', (busy ? 'Google bận ' + e.status : 'mất mạng') + ', tự thử lại');
      $('#ttsStatus').textContent = `${busy ? 'Máy chủ Google đang bận' : 'Mất mạng'}, tự thử lại sau ${sec} giây…`;
      await Promise.race([sleep(sec * 1000), new Promise(res => { this.retryNow = res; })]);
      if (token === this.token && this.playing) this.speak();
      return;
    }
    this.netTry = 0;
    this.pause();
    const title = showAiError(e);
    $('#ttsStatus').textContent = title;
    toast(title, 5000);
    if (!openSheetEl && !document.hidden) { openSheet('#sheetTts'); fillAiUI(); }
  },

  // Báo khi phải đổi loại giọng giữa chừng, để người nghe không bất ngờ
  tellModel(book, model) {
    const was = this.last;
    this.last = { book, model };
    if (was?.book === book && was.model !== model && model && model !== S.aiModel) {
      toast(`Giọng ${MODEL_NAME[S.aiModel]} tạm hết lượt hoặc đang bận, app đọc tiếp bằng ${MODEL_NAME[model]} nên giọng có thể hơi khác`, 7000);
    }
  },

  // Tạo lại đoạn đang nghe. Bản cũ chỉ bị thay khi bản mới đã xong.
  async redo() {
    const c = this.cur, rec = R.rec;
    if (!c || !rec || c.ch !== R.ch || this.redoing) return;
    const ch = c.ch, chTitle = R.book.chapters[ch].title, units = this.units, { text } = chunkText(units, c.s, c.e);
    if (!confirm(`Tạo lại khoảng ${fmtMin(Math.max(1, text.length / CPS / 60))} đang nghe, giọng ${S.accent === 'bac' ? 'miền Bắc' : 'miền Nam'}?\n\nTốn 1 lượt. Bản cũ vẫn giữ cho tới khi bản mới xong.`)) return;
    const btn = $('#ttsRedo'), label = btn.textContent;
    this.redoing = btn.disabled = true;
    btn.textContent = 'Đang tạo lại… có thể mất vài phút';
    if (this.playing) this.pause();
    const token = this.token;
    try {
      const v = voiceSig(), voice = S.aiVoice, style = fullStyle(), want = S.aiModel, key = await audioKey(text);
      const a = await synth(text, voice, style, { first: await chapterModel(rec, ch, c.s, v), fixed: true });
      await keepAudio({ key, book: rec.id, bookTitle: rec.title, ch, chTitle, s: c.s, e: c.e, v, want, model: a.model, dur: a.dur, size: a.blob.size, type: a.blob.type, t: Date.now() }, a.blob);
      clearAiError();
      if (R.rec === rec && R.ch === ch && !this.playing && token === this.token) {
        toast('Đã tạo lại xong');
        this.halt();
        this.ui = c.s;
        this.playing = this.mediaActive = true;
        this.lockScreen();
        this.updateUI();
        this.speak();
      } else toast('Đã tạo lại xong, lần nghe sau dùng bản mới');
    } catch (e) {
      console.error(e);
      showAiError(e);
      toast('Chưa tạo lại được, bản cũ vẫn còn nguyên', 5000);
    } finally {
      this.redoing = btn.disabled = false;
      btn.textContent = label;
    }
  },

  setLoading(on) { $('#ttsPlay').classList.toggle('loading', on); },

  highlight(u) {
    this.clearHighlight();
    Player.dong();
    if (!u) return;
    if (window.CSS && CSS.highlights && window.Highlight) CSS.highlights.set('tts', new Highlight(u.range));
    else { u.el.classList.add('tts-block'); this.hlEl = u.el; }
  },
  clearHighlight() {
    if (window.CSS && CSS.highlights) CSS.highlights.delete('tts');
    this.hlEl?.classList.remove('tts-block');
    this.hlEl = null;
  },

  async lockScreen() {
    // bản APK có phát nền + thanh thông báo nên tắt màn hình vẫn nghe tiếp, không cần giữ sáng
    if (NATIVE) { NATIVE.keepAwake(!NATIVE.mediaUpdate || Pre.all); return; }
    if (!Pre.all) return;   // nghe thì cứ để màn hình tắt; chỉ giữ sáng khi đang nạp sẵn
    try { if ('wakeLock' in navigator && !this.wake) { this.wake = await navigator.wakeLock.request('screen'); this.wake.addEventListener('release', () => { this.wake = null; }); } } catch { /* */ }
  },
  unlockScreen() { if (NATIVE) NATIVE.keepAwake(Pre.all); if (Pre.all) return; try { this.wake?.release(); } catch { /* */ } this.wake = null; },

  // Lùi / tới khoảng 15 giây (nút trên thanh thông báo, tai nghe)
  seekBy(sec) {
    const a = this.audio;
    if (!R.book || !a || !a.src || !this.cur || !isFinite(a.duration) || !(this.playing || this.aiPaused)) return;
    const t = a.currentTime + sec;
    if (t < a.duration - 0.3) { a.currentTime = Math.max(0, t); return; }
    if (!this.playing) { a.currentTime = Math.max(0, a.duration - 0.5); return; }
    this.halt(); this.ui = this.cur.e; this.speak();   // sang đoạn kế tiếp
  },

  async updateMedia() {
    if (!R.book || !this.mediaActive) return;
    const title = R.book.chapters[R.ch]?.title || R.book.title;
    const cover = await coverDataUrl();
    if (!this.mediaActive || !R.book) return; // đã đóng sách trong lúc chờ
    if (NATIVE) { NATIVE.mediaUpdate?.(title, R.book.title, this.dangPhat(), cover); return; }
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title, artist: R.book.title, artwork: [{ src: cover || 'icons/icon-512.png' }] });
    navigator.mediaSession.playbackState = this.dangPhat() ? 'playing' : 'paused';
  },

  updateUI() {
    this.updateMedia();
    const phat = this.dangPhat();
    $('#ttsPlay').classList.toggle('playing', phat);
    if (!this.playing) $('#ttsStatus').textContent = Ke.tt ? 'Đang nhắc câu hay lần trước' : this.units.length ? 'Đã tạm dừng' : 'Bấm Phát để nghe từ trang đang mở';
    $('#ttsPlay').setAttribute('aria-label', phat ? 'Tạm dừng' : 'Phát');
    $('#ttsRedo').hidden = !(this.cur && this.cur.ch === R.ch);
    this.updateMini();
  },
  // Thanh nghe nhỏ: ở trang chữ chỉ hiện khi đang đọc; ở tủ sách hiện cả khi tạm dừng
  updateMini() {
    const m = $('#ttsMini'), tu = !$('#library').hidden;
    m.hidden = !$('#player').hidden || !(tu ? this.dangNghe() : this.playing && !readerEl.classList.contains('ui'));
    m.classList.toggle('tu', tu);
    m.classList.toggle('playing', this.dangPhat());
    $('#library').classList.toggle('co-mini', tu && !m.hidden);
    $('#miniTxt').textContent = tu ? `${R.book?.chapters[R.ch]?.title || ''}` : 'Đang đọc';
    Player.sync();
    Nen.sync();
  },
};

/* ---------------------------- Nạp trước ---------------------------- */
const onMobileData = () => navigator.connection?.type === 'cellular';
const Pre = {
  on: false, all: false, n: 0, min: 0,

  kick() { if (!this.on) this.run(); },
  stop() { this.all = false; this.show(''); },

  async run() {
    this.on = true;
    let msg = '';
    try {
      for (;;) {
        const c = await this.next();
        if (!c) { if (this.all) msg = `Đã nạp hết sách từ chỗ đang đọc`; break; }
        if (c.job) { await c.job.catch(() => {}); continue; }
        this.show();
        try {
          const got = await chunkAudio(c.rec, c.ch, c.title, c.units, c);
          this.n++;
          this.min += chunkText(c.units, c.s, c.e).text.length / CPS / 60;
          if (!got.saved) { msg = 'Máy hết chỗ trống nên không lưu thêm được'; break; }
        } catch (e) {
          if (codeOf(e) === 'replan') continue;
          msg = codeOf(e) === 'quota' ? `Hết lượt hôm nay, có lại lúc ${clockOf(soonestReset())}` : offline(e) ? 'Mất mạng nên dừng nạp' : errorText(e).title;
          break;
        }
      }
    } catch (e) { console.error(e); }
    const wasAll = this.all;
    this.on = this.all = false;
    if (wasAll) {
      this.show(msg);
      TTS.unlockScreen();
      showCacheInfo();
    }
  },

  // đoạn kế tiếp chưa có âm thanh, tính từ chỗ đang nghe
  async next() {
    if (!R.book || !(this.all || TTS.playing)) return null;
    if (this.all && !TTS.playing) TTS.ready();
    const rec = R.rec, book = R.book, first = R.ch;
    let i = TTS.playing && TTS.cur?.ch === first ? TTS.cur.e : TTS.ui;
    let limit = this.all ? Infinity : onMobileData() ? 1 : { 1: 1, 3: 3 }[S.preload] || Infinity;
    if (Full.on) limit = 1;   // hết chỗ lưu: chỉ giữ trước một đoạn trong bộ nhớ
    let n = 0;
    for (let ch = first; ch < book.chapters.length; ch++, i = 0) {
      const units = unitsOf(ch);
      const ready = await readyChunks(rec, ch, units);
      if (R.book !== book) return null;
      while (i < units.length) {
        if (++n > limit) return null;
        const c = planChunk(units, ready, i);
        if (!c.key) return { ...c, rec, ch, units, title: book.chapters[ch].title };
        i = c.e;
      }
      if (!this.all) {
        if (ch > first) return null;
        if (limit === Infinity) limit = n + 1;   // cả chương + đoạn đầu chương sau cho liền mạch
      }
    }
    return null;
  },

  toggle() {
    if (this.all) { this.stop(); TTS.unlockScreen(); this.show('Đã dừng nạp (đoạn đang tạo vẫn được lưu nốt)'); return; }
    if (!Keys.list.length) { toast('Hãy thêm khoá API trước'); $('#keyInput').focus(); return; }
    if (onMobileData() && !confirm('Đang dùng 4G/5G. Vẫn nạp sẵn bằng dữ liệu di động?')) return;
    this.all = true;
    this.n = this.min = 0;
    TTS.lockScreen();
    this.show();
    this.kick();
  },

  show(msg) {
    $('#fillBtn').textContent = this.all ? '■ Dừng nạp' : '⬇ Nạp sẵn để nghe sau';
    const done = this.n ? `Đã nạp ${this.n} đoạn (~${fmtMin(this.min)}).` : '';
    if (this.all) $('#fillInfo').textContent = `${done} Đang nạp… hãy để app mở, đừng tắt màn hình.`.trim();
    else if (msg) $('#fillInfo').textContent = `${msg}. ${done}`.trim();
  },
};

/* ---------------------------- Báo lỗi ---------------------------- */
// lúc sớm nhất có lượt trở lại
function soonestReset() {
  const t = Keys.list.filter(k => !k.bad).flatMap(k => models().map(m => Keys.st(k, m).out)).filter(x => x > Date.now());
  return t.length ? Math.min(...t) : nextReset();
}
function errorText(e) {
  const code = codeOf(e);
  if (code === 'nokey') return { title: 'Chưa có khoá API.', tip: 'Dán khoá Gemini vào ô “Thêm khoá” rồi bấm Phát.' };
  if (code === 'badkey') return { title: 'Không khoá nào dùng được.', tip: 'Xem ghi chú đỏ ở từng khoá, xoá khoá hỏng và tạo khoá mới tại aistudio.google.com/apikey.' };
  if (code === 'quota') {
    return { title: `Hết lượt miễn phí, có lại lúc ${clockOf(soonestReset())}.`, tip: 'Phần đã tạo vẫn nghe lại được bình thường. ' + (S.onOut === 'cho' ? 'Muốn nghe tiếp ngay: mở “Tuỳ chọn thêm”, chọn “Nghe tiếp bằng loại kia”.' : 'Muốn nghe tiếp ngay thì thêm khoá của một dự án Google khác.') };
  }
  if (offline(e)) return { title: 'Không kết nối được tới Gemini.', tip: 'Kiểm tra Wi-Fi / 4G rồi bấm Phát. Phần âm thanh đã lưu vẫn nghe được khi không có mạng.' };
  if (code === 'hong') return { title: 'Âm thanh đoạn này bị hỏng.', tip: 'Bấm “Tạo lại đoạn này” để làm mới, tốn 1 lượt.' };
  if (code === 'short') return { title: 'Gemini trả về âm thanh bị cụt.', tip: 'Bấm Phát để thử lại.' };
  if (e?.status === 400) return { title: 'Gemini từ chối đọc đoạn này.', tip: 'Thử lật sang trang sau rồi bấm Phát.' };
  if (e?.status) return { title: 'Máy chủ Gemini đang trục trặc.', tip: 'Đợi vài phút rồi bấm Phát lại.' };
  return { title: 'Không phát được giọng đọc.', tip: '' };
}
function showAiError(e) {
  const { title, tip } = errorText(e);
  const box = $('#aiError');
  const msg = `${e?.status || ''} ${e?.reason || ''} ${e?.message || e || ''}`.trim();
  box.innerHTML = `<b>⚠️ ${esc(title)}</b>${tip ? `<p>${esc(tip)}</p>` : ''}<details><summary>Chi tiết lỗi</summary><code>${esc(msg)}</code></details>`;
  box.hidden = false;
  return title;
}
function clearAiError() { $('#aiError').hidden = true; }

/* ---------------------------- Bảng Nghe sách ---------------------------- */
function renderKeys() {
  const left = Keys.totalLeft(), n = Keys.list.length;
  const ok = Keys.list.filter(k => !k.bad && models().some(m => Keys.left(k, m) > 0)).length;
  $('#keySum').innerHTML = n
    ? `<b>Còn ~${left} lượt</b> <span>(tối đa ~${fmtMin(left * (isBig() ? 8 : 4))} nghe)</span><small>${ok}/${n} khoá sẵn sàng · Hồi đầy lúc ${clockOf(nextReset())}</small>`
    : '<b>Chưa có khoá nào</b><small>Cần ít nhất một khoá API Gemini miễn phí để nghe.</small>';
  const box = $('#keyList');
  if (box.contains(document.activeElement)) return;   // đang sửa tên khoá, đừng vẽ lại
  box.innerHTML = '';
  for (const k of Keys.list) {
    const row = document.createElement('div');
    row.className = 'key-row';
    const lefts = MODELS.map(m => `${MODEL_NAME[m]} ~${Keys.left(k, m)}`).join(' · ');
    const note = k.bad ? `<small class="bad">${esc(k.bad)}</small>`
      : k.checking ? '<small>Đang kiểm tra…</small>'
      : `<small>Còn lại: ${lefts} lượt</small>` + (k.shared ? '<small class="bad">Có vẻ chung dự án Google với khoá khác nên không thêm lượt</small>' : '');
    row.innerHTML = `<div class="key-main"><input class="key-name" value="${esc(k.name)}" aria-label="Tên khoá" maxlength="30" autocomplete="off"><span class="key-tail">…${esc(k.key.slice(-4))}</span>${note}</div><button class="key-del" aria-label="Xoá ${esc(k.name)}">✕</button>`;
    $('.key-name', row).onchange = e => { k.name = e.target.value.trim() || k.name; e.target.blur(); Keys.save(); };
    $('.key-name', row).onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
    $('.key-del', row).onclick = () => { if (confirm(`Xoá “${k.name}” khỏi app? Khoá trên trang Google vẫn còn.`)) Keys.remove(k.id); };
    box.append(row);
  }
}

function fillAiUI() {
  const sel = $('#aiVoice');
  if (!sel.children.length) {
    for (const g of ['nữ', 'nam']) {
      const og = document.createElement('optgroup');
      og.label = 'Giọng ' + g;
      for (const [name, gender, desc] of AI_VOICES) if (gender === g) og.append(new Option(`${name} — ${desc}`, name));
      sel.append(og);
    }
  }
  sel.value = S.aiVoice;
  $('#aiStyle').value = S.aiStyle;
  for (const seg of $$('#sheetTts .seg[data-key]')) for (const b of seg.children) b.classList.toggle('on', String(S[seg.dataset.key]) === b.dataset.v);
  $('#fillBox').hidden = !R.book;
  renderKeys();
  showCacheInfo();
}

async function showCacheInfo() {
  const box = $('#aiCacheInfo');
  try {
    const all = await DB.allAudioMeta();
    const mine = R.rec ? all.filter(m => m.book === R.rec.id) : [];
    const sum = (l, k) => l.reduce((s, m) => s + (m[k] || 0), 0);
    const size = sum(mine, 'size'), total = sum(all, 'size');
    box.innerHTML = (Full.on ? '⚠️ <b>Máy hết chỗ trống</b>, phần mới nghe không lưu được. Xoá bớt ảnh, video hoặc âm thanh sách đã nghe xong.<br>' : '') + (mine.length
      ? `🎧 Sách này đã lưu <b>${fmtMin(sum(mine, 'dur') / 60)}</b> âm thanh (${fmtMB(size)}). Nghe lại không tốn lượt, không cần mạng.`
      : '🎧 Phần nào đã nghe sẽ được lưu trong máy, nghe lại không tốn lượt.')
      + (total > size ? ` Tổng các sách: ${fmtMB(total)}.` : '')
      + (mine.length ? '<span class="cache-actions"><button class="btn-ghost" id="aiExport">💾 Lưu sách nói ra máy</button><button class="btn-ghost danger" id="aiClear">Xoá âm thanh sách này</button></span>' : '');
    if (!mine.length) return;
    $('#aiExport').onclick = () => exportAudiobook(R.rec.id, R.rec.title);
    $('#aiClear').onclick = async () => {
      if (!confirm(`Xoá ${fmtMB(size)} âm thanh của “${R.rec.title}”? Muốn nghe lại sẽ phải tốn lượt tạo lại.`)) return;
      await deleteBookAudio(R.rec.id);
      showCacheInfo();
    };
  } catch (e) { console.error(e); }
}

// đổi giọng / cách đọc khi đang nghe -> đọc lại từ câu hiện tại bằng thiết lập mới
function voiceChanged() {
  saveSettings();
  TTS.aiPaused = false;
  if (TTS.playing) TTS.skip(0);
}
for (const seg of $$('#sheetTts .seg[data-key]')) seg.onclick = e => {
  const b = e.target.closest('button');
  if (!b || S[seg.dataset.key] === b.dataset.v) return;
  S[seg.dataset.key] = b.dataset.v;
  if (seg.dataset.key === 'chunk') { Short.left = 0; Short.next = 2; }
  saveSettings();
  fillAiUI();
  if (seg.dataset.key === 'accent') { voiceChanged(); return; }
  if (TTS.playing) Pre.kick();
};
$('#aiVoice').onchange = e => { S.aiVoice = e.target.value; voiceChanged(); };
$('#aiStyle').onchange = e => { const t = e.target.value.trim(); S.aiStyle = noRegion(t) || AI_STYLE; if (t !== S.aiStyle && t) toast('Vùng miền đã có nút Miền Nam / Miền Bắc nên app bỏ ý đó khỏi lời dặn', 5000); e.target.value = S.aiStyle; voiceChanged(); };

function addKeys() {
  const inp = $('#keyInput');
  if (!inp.value.trim()) { inp.focus(); return; }
  const n = Keys.add(inp.value);
  if (!n) { toast('Khoá này không đúng dạng hoặc đã có trong danh sách', 4000); return; }
  inp.value = '';
  inp.blur();
  clearAiError();
  toast(n === 1 ? 'Đã thêm khoá' : `Đã thêm ${n} khoá`);
}
$('#keyAdd').onclick = addKeys;
$('#keyInput').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); addKeys(); } };
$('#fillBtn').onclick = () => Pre.toggle();

let testAudio = null;
$('#aiTest').onclick = async () => {
  if (!Keys.list.length) { toast('Hãy thêm khoá API trước'); $('#keyInput').focus(); return; }
  const btn = $('#aiTest');
  btn.disabled = true;
  btn.textContent = 'Đang tạo giọng…';
  try {
    const text = `Xin chào, mình là ${S.aiVoice}. Chiều hôm ấy, gió từ bãi ngô thổi xuống bến sông, mang theo mùi khói rơm. “Ông ơi, ông còn chở chuyến nữa không ạ?” cô bé hỏi, giọng đầy hồi hộp.`;
    const key = await audioKey(text);
    let blob = await DB.getAudio(key).catch(() => null);
    if (!blob) {
      const a = await synth(text, S.aiVoice, fullStyle());
      blob = a.blob;
      await DB.putAudio(key, blob).then(() => DB.putAudioMeta({ key, book: 'test', size: blob.size, type: blob.type, t: Date.now() })).catch(() => {});
    }
    if (TTS.dangPhat()) TTS.pause();
    if (testAudio) { testAudio.pause(); URL.revokeObjectURL(testAudio.src); }
    testAudio = new Audio(URL.createObjectURL(blob));
    testAudio.playbackRate = Number(S.rate) || 1;
    await testAudio.play();
    clearAiError();
  } catch (e) {
    console.error(e);
    showAiError(e);
    $('#aiError').scrollIntoView({ block: 'center', behavior: 'smooth' });
  } finally {
    btn.disabled = false;
    btn.textContent = '▶ Nghe thử giọng này (tốn 1 lượt)';
  }
};

$('#btnListen').onclick = () => { setUI(false); Player.mo(); };
$('#ttsPlay').onclick = () => { if (testAudio) testAudio.pause(); TTS.dangPhat() ? TTS.pause() : TTS.start(); };
$('#ttsPrev').onclick = () => TTS.skip(-1);
$('#ttsNext').onclick = () => TTS.skip(1);
$('#ttsRedo').onclick = () => TTS.redo();
setInterval(() => TTS.watch(), 5000);
window.addEventListener('online', () => TTS.retryNow?.());
$('#rate').value = S.rate;
$('#rateOut').textContent = Number(S.rate).toFixed(1) + '×';
$('#rate').oninput = e => { S.rate = Number(e.target.value); $('#rateOut').textContent = S.rate.toFixed(1) + '×'; if (TTS.audio) TTS.audio.playbackRate = S.rate; };
$('#rate').onchange = () => saveSettings();
// Nút trên thanh thông báo / màn hình khoá / tai nghe gọi vào đây
window.__media = action => {
  if (!R.book) return;
  if (action === 'play') { if (!TTS.dangPhat()) TTS.start(); }
  else if (action === 'pause') { if (TTS.dangPhat()) TTS.pause(); }
  else if (action === 'toggle') { TTS.dangPhat() ? TTS.pause() : TTS.start(); }
  else if (action === 'fwd') TTS.seekBy(15);
  else if (action === 'back') TTS.seekBy(-15);
};
if (!NATIVE && 'mediaSession' in navigator) {
  for (const [name, act] of [['play', 'play'], ['pause', 'pause'], ['stop', 'pause'], ['seekbackward', 'back'], ['seekforward', 'fwd'], ['previoustrack', 'back'], ['nexttrack', 'fwd']]) {
    try { navigator.mediaSession.setActionHandler(name, () => window.__media(act)); } catch { /* trình duyệt không có nút này */ }
  }
}
