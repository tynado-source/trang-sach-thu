'use strict';

/* =====================================================================
   Sao lưu / khôi phục tủ sách bằng một file duy nhất trong Download
   Dạng file: "TSBACK01" + độ dài phần đầu (4 byte) + phần đầu JSON + các file nối nhau
   Khoá API KHÔNG được ghi vào file sao lưu.
   ===================================================================== */
const BK_MAGIC = 'TSBACK01';

async function backupLibrary() {
  const books = await DB.allBooks();
  if (!books.length) { toast('Tủ sách còn trống, chưa có gì để sao lưu'); return; }
  const ids = new Set(books.map(b => b.id));
  const audio = (await DB.allAudioMeta()).filter(m => ids.has(m.book));
  const size = audio.reduce((s, m) => s + (m.size || 0), 0);
  const withAudio = audio.length > 0 && confirm(`Sao lưu kèm ${fmtMB(size)} âm thanh đã tạo?\n\nOK: kèm âm thanh.\nHuỷ: chỉ sao lưu sách và vị trí đọc.`);
  loading(true, 'Đang sao lưu tủ sách…');
  try {
    const parts = [], items = [];
    const put = (kind, id, blob) => { if (blob) { items.push({ kind, id, size: blob.size, type: blob.type }); parts.push(blob); } };
    for (const b of books) {
      put('file', b.id, await DB.getFile(b.id));
      put('file', b.id + '#pdf', await DB.getFile(b.id + '#pdf'));
      put('cover', b.id, b.cover);
    }
    const metas = [];
    if (withAudio) for (const m of audio) { const blob = await DB.getAudio(m.key); if (blob) { metas.push(m); put('audio', m.key, blob); } }
    const head = new TextEncoder().encode(JSON.stringify({ at: Date.now(), settings: S, notes: await DB.allNotes(), dem: Dem.so, vuon: Vuon.so, books: books.map(b => ({ ...b, cover: null })), metas, items }));
    const len = new DataView(new ArrayBuffer(4));
    len.setUint32(0, head.length, true);
    const d = new Date(), p2 = n => String(n).padStart(2, '0');
    const name = `TrangSach-${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}.tsbackup`;
    await saveToDownloads('Trang Sách/Sao lưu', name, 'application/octet-stream', new Blob([BK_MAGIC, len.buffer, head, ...parts], { type: 'application/octet-stream' }));
    Backup.set({ last: Date.now() });
    $('#backupCard').hidden = true;
    loading(false);
    toast(`Đã sao lưu ${books.length} cuốn vào ${NATIVE ? 'Download/Trang Sách/Sao lưu' : 'mục Tải xuống'}`, 6000);
  } catch (e) {
    console.error(e);
    loading(false);
    toast('Không sao lưu được: ' + niceErr(e), 6000);
  }
}

async function restoreLibrary(file) {
  loading(true, 'Đang khôi phục tủ sách…');
  try {
    if (await file.slice(0, 8).text() !== BK_MAGIC) throw new Error('đây không phải file sao lưu của Trang Sách');
    const len = new DataView(await file.slice(8, 12).arrayBuffer()).getUint32(0, true);
    let info;
    try { info = JSON.parse(await file.slice(12, 12 + len).text()); } catch { throw new Error('file sao lưu bị hỏng'); }
    let at = 12 + len;
    const blobs = new Map();
    for (const it of info.items) { blobs.set(it.kind + '|' + it.id, file.slice(at, at + it.size, it.type)); at += it.size; }
    if (at !== file.size) throw new Error('file sao lưu bị thiếu, hãy chép lại file');
    // chép hẳn vào máy, không giữ liên kết tới file sao lưu
    const own = async b => b && new Blob([await b.arrayBuffer()], { type: b.type });
    const have = new Map((await DB.allBooks()).map(b => [b.id, b]));
    let n = 0;
    for (const b of info.books) {
      const old = have.get(b.id);
      if (old) {
        // đã có sách này: chỉ lấy vị trí đọc nếu bản sao lưu mới hơn
        if ((b.lastRead || 0) > (old.lastRead || 0)) await DB.putBook({ ...old, progress: b.progress, lastRead: b.lastRead });
        continue;
      }
      const main = blobs.get('file|' + b.id);
      if (!main) continue;
      await DB.putFile(b.id, await own(main));
      const pdf = blobs.get(`file|${b.id}#pdf`);
      if (pdf) await DB.putFile(b.id + '#pdf', await own(pdf));
      await DB.putBook({ ...b, cover: await own(blobs.get('cover|' + b.id)) || null });
      n++;
    }
    for (const m of info.metas) {
      const a = blobs.get('audio|' + m.key);
      if (a && !(await DB.getAudioMeta(m.key))) { await DB.putAudio(m.key, await own(a)); await DB.putAudioMeta(m); }
    }
    const coGhi = new Set((await DB.allNotes()).map(x => x.id));
    for (const g of info.notes || []) if (g?.id && !coGhi.has(g.id)) await DB.putNote(g);
    Dem.gop(info.dem);
    Vuon.gop(info.vuon);
    for (const k of Object.keys(DEFAULTS)) if (typeof info.settings?.[k] === typeof DEFAULTS[k]) S[k] = info.settings[k];
    if (info.at > Backup.get().last) Backup.set({ last: info.at });
    saveSettings();
    applySettings();
    loading(false);
    toast(`Đã khôi phục ${n} cuốn sách` + (info.books.length > n ? `, ${info.books.length - n} cuốn đã có sẵn` : ''), 5000);
    await refreshLibrary();
  } catch (e) {
    console.error(e);
    loading(false);
    toast('Không khôi phục được: ' + niceErr(e), 6000);
  }
}

$('#btnBackup').onclick = () => luiRoi(backupLibrary);
$('#btnRestore').onclick = () => $('#restoreInput').click();
$('#restoreInput').onchange = e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  closeSheet();
  restoreLibrary(f);
};
