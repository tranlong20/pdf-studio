// Lõi xử lý PDF thuần JS — chạy được cả trong trình duyệt/Tauri lẫn Node (để test).
import { PDFDocument, PDFName, PDFRawStream, StandardFonts, degrees, rgb } from '@cantoo/pdf-lib';
import * as fontkit from 'fontkit';

/** Tuỳ chọn nhúng font Unicode: tắt 'ccmp' (ghép/tách dấu) để chữ có dấu như ị, ụ được lưu nguyên một ký tự -> tìm kiếm/copy đúng. */
const UNI_FONT = { subset: true, features: { ccmp: false } };
const nfc = (t) => String(t).normalize('NFC');

const load = (bytes, password) =>
  PDFDocument.load(bytes, password ? { password } : { ignoreEncryption: false });

/** Parse "1-3,5,8-" thành mảng chỉ số trang (0-based). */
export function parseRanges(text, total) {
  const out = [];
  for (const part of String(text).split(',').map((s) => s.trim()).filter(Boolean)) {
    const m = part.match(/^(\d*)\s*-\s*(\d*)$/);
    if (m) {
      const a = m[1] ? parseInt(m[1], 10) : 1;
      const b = m[2] ? parseInt(m[2], 10) : total;
      if (a < 1 || b > total || a > b) throw new Error(`Khoảng trang không hợp lệ: "${part}" (PDF có ${total} trang)`);
      for (let i = a; i <= b; i++) out.push(i - 1);
    } else if (/^\d+$/.test(part)) {
      const n = parseInt(part, 10);
      if (n < 1 || n > total) throw new Error(`Trang ${n} không tồn tại (PDF có ${total} trang)`);
      out.push(n - 1);
    } else {
      throw new Error(`Không hiểu "${part}". Ví dụ đúng: 1-3, 5, 8-`);
    }
  }
  if (!out.length) throw new Error('Chưa nhập trang nào.');
  return out;
}

export async function pageCount(bytes, password) {
  return (await load(bytes, password)).getPageCount();
}

export async function mergePdfs(list) {
  const out = await PDFDocument.create();
  for (const bytes of list) {
    const src = await load(bytes);
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((p) => out.addPage(p));
  }
  return out.save();
}

/** Trả về mảng {name, bytes}. mode: 'ranges' | 'each' | 'every' */
export async function splitPdf(bytes, { mode, ranges, every = 1 }) {
  const src = await load(bytes);
  const total = src.getPageCount();
  let groups = [];
  if (mode === 'each') groups = src.getPageIndices().map((i) => [i]);
  else if (mode === 'every') {
    const n = Math.max(1, parseInt(every, 10) || 1);
    for (let i = 0; i < total; i += n) groups.push(src.getPageIndices().slice(i, i + n));
  } else {
    // mỗi khoảng cách nhau bởi ; thành một file riêng, hoặc một file nếu chỉ có một nhóm
    groups = String(ranges).split(';').filter((s) => s.trim()).map((g) => parseRanges(g, total));
  }
  const files = [];
  for (let k = 0; k < groups.length; k++) {
    const doc = await PDFDocument.create();
    const pages = await doc.copyPages(src, groups[k]);
    pages.forEach((p) => doc.addPage(p));
    files.push({ name: `phan-${String(k + 1).padStart(2, '0')}.pdf`, bytes: await doc.save() });
  }
  return files;
}

export async function rotatePdf(bytes, { angle, pages }) {
  const doc = await load(bytes);
  const idx = pages ? parseRanges(pages, doc.getPageCount()) : doc.getPageIndices();
  for (const i of idx) {
    const p = doc.getPage(i);
    p.setRotation(degrees((p.getRotation().angle + angle + 360) % 360));
  }
  return doc.save();
}

/** Dựng tài liệu mới chỉ gồm các trang giữ lại (pdf-lib không dọn đối tượng mồ côi, nên removePage để sót dữ liệu). */
async function keepPages(src, indices) {
  const out = await PDFDocument.create();
  (await out.copyPages(src, indices)).forEach((p) => out.addPage(p));
  return out.save({ useObjectStreams: true });
}

export async function deletePages(bytes, pagesText) {
  const doc = await load(bytes);
  const del = new Set(parseRanges(pagesText, doc.getPageCount()));
  const keep = doc.getPageIndices().filter((i) => !del.has(i));
  if (!keep.length) throw new Error('Không thể xóa hết tất cả các trang.');
  return keepPages(doc, keep);
}

export async function reorderPages(bytes, orderText) {
  const src = await load(bytes);
  const order = parseRanges(orderText, src.getPageCount());
  const doc = await PDFDocument.create();
  (await doc.copyPages(src, order)).forEach((p) => doc.addPage(p));
  return doc.save();
}

export async function imagesToPdf(images) {
  // images: [{bytes, type: 'png'|'jpg'}]
  const doc = await PDFDocument.create();
  for (const im of images) {
    const img = im.type === 'png' ? await doc.embedPng(im.bytes) : await doc.embedJpg(im.bytes);
    const page = doc.addPage([img.width, img.height]);
    page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
  }
  return doc.save();
}

/** Nhúng font Unicode (TTF) nếu có, nếu không dùng Helvetica và bỏ dấu. Trả về {font, encode}. */
async function pickFont(doc, fontBytes, standard) {
  if (fontBytes) {
    doc.registerFontkit(fontkit);
    return { font: await doc.embedFont(fontBytes, UNI_FONT), encode: nfc };
  }
  return { font: await doc.embedFont(standard), encode: stripDiacritics };
}

export async function watermarkText(bytes, { text, size = 60, opacity = 0.25, angle = 45, color = '#888888', fontBytes }) {
  const doc = await load(bytes);
  const { font, encode } = await pickFont(doc, fontBytes, StandardFonts.HelveticaBold);
  const c = hexToRgb(color);
  const safe = encode(text);
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    const w = font.widthOfTextAtSize(safe, size);
    const rad = (angle * Math.PI) / 180;
    page.drawText(safe, {
      x: width / 2 - (w / 2) * Math.cos(rad),
      y: height / 2 - (w / 2) * Math.sin(rad),
      size, font, color: c, opacity, rotate: degrees(angle),
    });
  }
  return doc.save();
}

export async function addPageNumbers(bytes, { format = '{n} / {total}', size = 10, fontBytes }) {
  const doc = await load(bytes);
  const { font, encode } = await pickFont(doc, fontBytes, StandardFonts.Helvetica);
  const total = doc.getPageCount();
  doc.getPages().forEach((p, i) => {
    const t = encode(format.replace('{n}', i + 1).replace('{total}', total));
    const w = font.widthOfTextAtSize(t, size);
    p.drawText(t, { x: (p.getWidth() - w) / 2, y: 20, size, font, color: rgb(0.3, 0.3, 0.3) });
  });
  return doc.save();
}

/** Chèn chữ ký PNG. pos: {page (0-based), x, y, width} theo tỉ lệ 0..1 của trang (gốc trên-trái). */
export async function signPdf(bytes, { pngBytes, page, x, y, width }) {
  const doc = await load(bytes);
  const img = await doc.embedPng(pngBytes);
  const p = doc.getPage(page);
  const { width: pw, height: ph } = p.getSize();
  const w = width * pw;
  const h = (img.height / img.width) * w;
  p.drawImage(img, { x: x * pw, y: ph - y * ph - h, width: w, height: h });
  return doc.save();
}

export async function protectPdf(bytes, { userPassword, ownerPassword, allowPrint = true, allowCopy = false, allowModify = false }) {
  if (!userPassword) throw new Error('Cần nhập mật khẩu.');
  const doc = await load(bytes);
  doc.encrypt({
    userPassword,
    ownerPassword: ownerPassword || userPassword + '#owner',
    permissions: {
      printing: allowPrint ? 'highResolution' : false,
      copying: allowCopy,
      modifying: allowModify,
      annotating: allowModify,
      fillingForms: allowModify,
      contentAccessibility: true,
      documentAssembly: allowModify,
    },
  });
  return doc.save();
}

export async function unlockPdf(bytes, password) {
  let doc;
  try {
    doc = await PDFDocument.load(bytes, { password });
  } catch (e) {
    throw new Error('Mật khẩu sai hoặc file không mở được: ' + e.message);
  }
  // Lưu lại thành bản không mã hóa
  const out = await PDFDocument.create();
  (await out.copyPages(doc, doc.getPageIndices())).forEach((p) => out.addPage(p));
  return out.save();
}

export async function stripMetadata(bytes) {
  const doc = await load(bytes);
  doc.setTitle(''); doc.setAuthor(''); doc.setSubject(''); doc.setKeywords([]);
  doc.setProducer(''); doc.setCreator('');
  return doc.save();
}

/** Nén nhẹ: lưu lại với object streams, bỏ metadata. Giảm ít nhưng giữ nguyên chữ/vector. */
export async function compressLight(bytes) {
  const doc = await load(bytes);
  doc.setProducer(''); doc.setCreator('');
  return doc.save({ useObjectStreams: true });
}

/** Dựng PDF từ các trang đã raster hoá (dùng cho nén mạnh). pages: [{bytes(jpeg), width, height}] (đơn vị pt) */
export async function buildFromJpegPages(pages) {
  const doc = await PDFDocument.create();
  for (const pg of pages) {
    const img = await doc.embedJpg(pg.bytes);
    const page = doc.addPage([pg.width, pg.height]);
    page.drawImage(img, { x: 0, y: 0, width: pg.width, height: pg.height });
  }
  return doc.save({ useObjectStreams: true });
}

function hexToRgb(h) {
  const m = h.replace('#', '');
  const n = parseInt(m.length === 3 ? m.split('').map((c) => c + c).join('') : m, 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}
export function stripDiacritics(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^\x20-\x7E]/g, '?');
}

/** Tạo font TrueType "rỗng" (mọi glyph không có nét vẽ) chỉ chứa các ký tự cho trước.
 *  Dùng cho lớp chữ vô hình của PDF OCR: chỉ cần ánh xạ ký tự để tìm kiếm/copy được, không cần hình dạng,
 *  nên không phải nhúng font Trung/Nhật/Hàn nặng hàng chục MB. */
export function buildGhostFont(codepoints) {
  const chars = [...new Set(codepoints)].sort((a, b) => a - b);
  const n = chars.length + 1; // glyph 0 = .notdef
  const wide = (c) => (c >= 0x1100 && c <= 0x11ff) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7af) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe6f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x20000 && c <= 0x3fffd);
  const adv = (c) => (c === 0x20 ? 280 : wide(c) ? 1000 : 550);
  const u16 = (v) => [(v >> 8) & 255, v & 255];
  const u32 = (v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
  const zeros = (k) => new Array(k).fill(0);

  const head = [...u32(0x00010000), ...u32(0x00010000), ...u32(0), ...u32(0x5f0f3cf5), ...u16(0), ...u16(1000), ...zeros(16),
    ...u16(0), ...u16(-200), ...u16(1000), ...u16(800), ...u16(0), ...u16(8), ...u16(2), ...u16(1), ...u16(0)];
  const hhea = [...u32(0x00010000), ...u16(800), ...u16(-200), ...u16(0), ...u16(1000), ...u16(0), ...u16(0), ...u16(1000), ...u16(1), ...u16(0), ...u16(0), ...zeros(8), ...u16(0), ...u16(n)];
  const maxp = [...u32(0x00010000), ...u16(n), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u16(1), ...zeros(14)];
  const hmtx = [];
  for (let i = 0; i < n; i++) hmtx.push(...u16(i === 0 ? 500 : adv(chars[i - 1])), ...u16(0));
  const loca = zeros(4 * (n + 1));
  const glyf = zeros(4);
  // cmap: một bảng con định dạng 12 (UCS-4), các ký tự liên tiếp gộp thành một nhóm
  const groups = [];
  chars.forEach((c, i) => {
    const g = groups[groups.length - 1];
    if (g && g.end + 1 === c) g.end = c; else groups.push({ start: c, end: c, gid: i + 1 });
  });
  const sub = [...u16(12), ...u16(0), ...u32(16 + 12 * groups.length), ...u32(0), ...u32(groups.length)];
  for (const g of groups) sub.push(...u32(g.start), ...u32(g.end), ...u32(g.gid));
  const cmap = [...u16(0), ...u16(2), ...u16(0), ...u16(4), ...u32(20), ...u16(3), ...u16(10), ...u32(20), ...sub];
  const utf16 = (t) => [...t].flatMap((ch) => u16(ch.charCodeAt(0)));
  const names = [[1, 'GhostText'], [2, 'Regular'], [4, 'GhostText'], [6, 'GhostText']];
  const strs = []; const recs = [];
  for (const [id, text] of names) { const b = utf16(text); recs.push(...u16(3), ...u16(1), ...u16(0x409), ...u16(id), ...u16(b.length), ...u16(strs.length)); strs.push(...b); }
  const name = [...u16(0), ...u16(names.length), ...u16(6 + 12 * names.length), ...recs, ...strs];
  const post = [...u32(0x00030000), ...zeros(28)];

  const tables = { cmap, glyf, head, hhea, hmtx, loca, maxp, name, post }; // đã theo thứ tự chữ cái
  const tags = Object.keys(tables);
  const pad = (a) => { const r = a.slice(); while (r.length % 4) r.push(0); return r; };
  const sum = (a) => { let t = 0; for (let i = 0; i < a.length; i += 4) t = (t + ((a[i] << 24) | (a[i + 1] << 16) | (a[i + 2] << 8) | a[i + 3])) >>> 0; return t; };
  const out = [...u32(0x00010000), ...u16(tags.length), ...u16(128), ...u16(3), ...u16(tags.length * 16 - 128)];
  let off = 12 + 16 * tags.length; const body = [];
  for (const tag of tags) {
    const data = pad(tables[tag]);
    out.push(...[...tag].map((ch) => ch.charCodeAt(0)), ...u32(sum(data)), ...u32(off), ...u32(tables[tag].length));
    body.push(...data); off += data.length;
  }
  return Uint8Array.from([...out, ...body]);
}

// Ký tự Noto Sans vẽ được (Latin, Việt, Hy Lạp/Cyrillic, dấu câu); ngoài đó dùng font rỗng ở trên cho lớp chữ ẩn
const NOTO_RANGE = /^[\u0000-ͯḀ-ỿЀ-ӿ -⁯]*$/;

/** PDF tìm kiếm được: ảnh trang + lớp chữ vô hình (OCR). pages: [{jpeg, widthPt, heightPt, imgW, imgH, lines}] */
export async function buildSearchablePdf(pages, fontBytes) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fontBytes, UNI_FONT);
  const needGhost = (t) => !NOTO_RANGE.test(t);
  const ghostCps = [];
  for (const pg of pages) for (const l of pg.lines) { const t = nfc(l.text); if (needGhost(t)) for (const ch of t) ghostCps.push(ch.codePointAt(0)); }
  const ghost = ghostCps.length ? await doc.embedFont(buildGhostFont(ghostCps), UNI_FONT) : null;
  for (const pg of pages) {
    const img = await doc.embedJpg(pg.jpeg);
    const page = doc.addPage([pg.widthPt, pg.heightPt]);
    page.drawImage(img, { x: 0, y: 0, width: pg.widthPt, height: pg.heightPt });
    const sx = pg.widthPt / pg.imgW, sy = pg.heightPt / pg.imgH;
    for (const l of pg.lines) {
      try {
        const text = nfc(l.text);
        const f = needGhost(text) ? ghost : font;
        const w = (l.x1 - l.x0) * sx, h = (l.y1 - l.y0) * sy;
        const unit = f.widthOfTextAtSize(text, 1);
        if (!unit || w <= 0 || h <= 0) continue;
        const size = Math.max(1, Math.min(w / unit, h * 1.3));
        page.drawText(text, { x: l.x0 * sx, y: pg.heightPt - l.y1 * sy + h * 0.2, size, font: f, opacity: 0 });
      } catch { /* bỏ qua dòng có ký tự không ghi được */ }
    }
  }
  return doc.save({ useObjectStreams: true });
}

const mm = (v) => (v * 72) / 25.4;

/** Cắt lề (mm) bằng CropBox. */
export async function cropPdf(bytes, { top = 0, right = 0, bottom = 0, left = 0, pages }) {
  const doc = await load(bytes);
  const idx = pages ? parseRanges(pages, doc.getPageCount()) : doc.getPageIndices();
  for (const i of idx) {
    const p = doc.getPage(i);
    const b = p.getCropBox();
    const w = b.width - mm(left) - mm(right), h = b.height - mm(top) - mm(bottom);
    if (w < 20 || h < 20) throw new Error(`Cắt quá nhiều ở trang ${i + 1}: phần còn lại quá nhỏ.`);
    p.setCropBox(b.x + mm(left), b.y + mm(bottom), w, h);
  }
  return doc.save();
}

/** Xếp nhiều trang lên một tờ. */
export async function nupPdf(bytes, { cols = 2, rows = 1, size = 'a4', landscape = false, margin = 10, gap = 5, border = false }) {
  const src = await load(bytes);
  const out = await PDFDocument.create();
  const emb = await out.embedPdf(src, src.getPageIndices());
  let W = 595.28, H = 841.89;
  if (size === 'original') { const f = src.getPage(0).getSize(); W = f.width; H = f.height; }
  else if (landscape) [W, H] = [H, W];
  const per = cols * rows, m = mm(margin), g = mm(gap);
  const cw = (W - 2 * m - g * (cols - 1)) / cols, ch = (H - 2 * m - g * (rows - 1)) / rows;
  if (cw < 20 || ch < 20) throw new Error('Lề/khoảng cách quá lớn so với số trang trên mỗi tờ.');
  for (let s = 0; s < emb.length; s += per) {
    const page = out.addPage([W, H]);
    for (let k = 0; k < per && s + k < emb.length; k++) {
      const e = emb[s + k], c = k % cols, r = Math.floor(k / cols);
      const sc = Math.min(cw / e.width, ch / e.height);
      const w = e.width * sc, h = e.height * sc;
      const x = m + c * (cw + g) + (cw - w) / 2, y = H - m - (r + 1) * ch - r * g + (ch - h) / 2;
      page.drawPage(e, { x, y, width: w, height: h });
      if (border) page.drawRectangle({ x, y, width: w, height: h, borderWidth: 0.5, borderColor: rgb(0.6, 0.6, 0.6) });
    }
  }
  return out.save();
}

export async function flattenForms(bytes, fontBytes) {
  const doc = await load(bytes);
  let n = 0;
  try {
    const form = doc.getForm();
    const fields = form.getFields();
    n = fields.length;
    // pdf-lib vẽ lại ô điền bằng font Helvetica (chỉ Latin-1) nên "ă, ơ, ề…" sẽ thành "?" — dùng font Unicode khi cần
    const needsUnicode = fontBytes && fields.some((f) => {
      const v = f.getText ? f.getText() : f.getSelected ? [].concat(f.getSelected()).join('') : '';
      return /[^\u0000-\u00FF]/.test(v || '');
    });
    if (needsUnicode) {
      doc.registerFontkit(fontkit);
      for (const f of fields) form.markFieldAsDirty(f.ref); // file đã lưu coi mọi ô là "mới", phải đánh dấu thì mới vẽ lại
      form.updateFieldAppearances(await doc.embedFont(fontBytes, UNI_FONT));
      form.flatten({ updateFieldAppearances: false });
    } else form.flatten();
  } catch { /* không có form */ }
  return { bytes: await doc.save(), fields: n };
}

/** Bỏ toàn bộ chú thích (bình luận, highlight, link…) và dựng lại file để không sót dữ liệu. */
export async function removeAnnotations(bytes) {
  const doc = await load(bytes);
  for (const p of doc.getPages()) p.node.delete(PDFName.of('Annots'));
  return keepPages(doc, doc.getPageIndices());
}

export async function readMetadata(bytes, password) {
  const d = await PDFDocument.load(bytes, { updateMetadata: false, ...(password ? { password } : {}) });
  return { title: d.getTitle() || '', author: d.getAuthor() || '', subject: d.getSubject() || '', keywords: d.getKeywords() || '', creator: d.getCreator() || '', producer: d.getProducer() || '' };
}

export async function setMetadata(bytes, m) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  doc.setTitle(m.title || ''); doc.setAuthor(m.author || ''); doc.setSubject(m.subject || '');
  doc.setKeywords(m.keywords ? [String(m.keywords).trim()] : []); // 1 phần tử để giữ nguyên dấu phẩy
  doc.setCreator(m.creator || ''); doc.setProducer(m.producer || '');
  return doc.save();
}

/** Đánh số Bates: tiền tố + số có đệm 0 + hậu tố. */
export async function addBates(bytes, { prefix = '', start = 1, digits = 6, suffix = '', position = 'br', size = 10, fontBytes }) {
  const doc = await load(bytes);
  const { font, encode } = await pickFont(doc, fontBytes, StandardFonts.Helvetica);
  doc.getPages().forEach((p, i) => {
    const t = encode(`${prefix}${String(start + i).padStart(digits, '0')}${suffix}`);
    const w = font.widthOfTextAtSize(t, size);
    const x = position === 'bl' ? 28 : position === 'bc' ? (p.getWidth() - w) / 2 : p.getWidth() - w - 28;
    p.drawText(t, { x, y: 22, size, font, color: rgb(0.1, 0.1, 0.1) });
  });
  return doc.save();
}

/** Đóng dấu ảnh (logo, con dấu) lên các trang. */
export async function stampImage(bytes, { imgBytes, type, position = 'mc', widthPct = 30, opacity = 0.6, pages }) {
  const doc = await load(bytes);
  const img = type === 'png' ? await doc.embedPng(imgBytes) : await doc.embedJpg(imgBytes);
  const idx = pages ? parseRanges(pages, doc.getPageCount()) : doc.getPageIndices();
  for (const i of idx) {
    const p = doc.getPage(i);
    const { width: pw, height: ph } = p.getSize();
    const w = (widthPct / 100) * pw, h = (img.height / img.width) * w, m = 24;
    const x = position.includes('l') ? m : position.includes('r') ? pw - w - m : (pw - w) / 2;
    const y = position.includes('t') ? ph - h - m : position.includes('b') ? m : (ph - h) / 2;
    p.drawImage(img, { x, y, width: w, height: h, opacity });
  }
  return doc.save();
}

/** Văn bản / Markdown đơn giản -> PDF A4 (tiêu đề #, gạch đầu dòng, tự xuống dòng). Cần font Unicode. */
export async function textToPdf(text, { fontBytes, boldBytes, size = 11 }) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const R = await doc.embedFont(fontBytes, UNI_FONT);
  const B = await doc.embedFont(boldBytes, UNI_FONT);
  const W = 595.28, H = 841.89, M = 56, maxW = W - 2 * M;
  let page = doc.addPage([W, H]), y = H - M;
  const ensure = (h) => { if (y - h < M) { page = doc.addPage([W, H]); y = H - M; } };
  const wrap = (t, font, sz, width) => {
    const out = []; let line = '';
    for (const word of t.split(/(\s+)/)) {
      const test = line + word;
      if (font.widthOfTextAtSize(test, sz) > width && line.trim()) { out.push(line.trimEnd()); line = word.trimStart(); } else line = test;
    }
    out.push(line.trimEnd());
    return out;
  };
  const clean = (t) => t.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)').replace(/\*\*|__|`/g, '').replace(/\t/g, '    ');
  for (const raw of nfc(text).replace(/\r\n?/g, '\n').split('\n')) {
    const h = raw.match(/^(#{1,3})\s+(.*)$/);
    const bl = raw.match(/^\s*[-*+]\s+(.*)$/);
    let font = R, sz = size, indent = 0, t = clean(raw), pre = '';
    if (h) { font = B; sz = [20, 16, 13][h[1].length - 1]; t = clean(h[2]); y -= sz * 0.4; }
    else if (bl) { indent = 14; t = clean(bl[1]); pre = '•'; }
    if (!t.trim()) { y -= size * 0.8; continue; }
    const lines = wrap(t, font, sz, maxW - indent);
    lines.forEach((ln, k) => {
      ensure(sz * 1.35);
      y -= sz * 1.35;
      if (k === 0 && pre) page.drawText(pre, { x: M + 2, y, size: sz, font });
      page.drawText(ln, { x: M + indent, y, size: sz, font });
    });
    if (h) y -= sz * 0.2;
  }
  return doc.save({ useObjectStreams: true });
}

/** Trích ảnh JPEG nhúng nguyên bản. Ảnh dạng khác (Flate…) chỉ được đếm vào `skipped`. */
export async function extractJpegs(bytes) {
  const doc = await load(bytes);
  const files = []; let skipped = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    if (obj.dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;
    const f = obj.dict.get(PDFName.of('Filter'));
    if (f === PDFName.of('DCTDecode') || (f && f.asArray && f.asArray().length === 1 && f.asArray()[0] === PDFName.of('DCTDecode'))) {
      files.push({ name: `anh-${String(files.length + 1).padStart(3, '0')}.jpg`, bytes: obj.contents, mime: 'image/jpeg' });
    } else skipped++;
  }
  return { files, skipped };
}

/** Che thật sự: trang có vùng che được thay bằng ảnh (chữ gốc bị loại bỏ), các trang khác giữ nguyên.
 *  map: {pageIndex0: {jpeg, widthPt, heightPt}}. Dựng file mới để không sót nội dung gốc. */
export async function replacePagesWithImages(bytes, map) {
  const src = await load(bytes);
  const out = await PDFDocument.create();
  for (let i = 0; i < src.getPageCount(); i++) {
    const v = map[i];
    if (v) {
      const img = await out.embedJpg(v.jpeg);
      out.addPage([v.widthPt, v.heightPt]).drawImage(img, { x: 0, y: 0, width: v.widthPt, height: v.heightPt });
    } else {
      const [p] = await out.copyPages(src, [i]);
      out.addPage(p);
    }
  }
  return out.save({ useObjectStreams: true });
}
