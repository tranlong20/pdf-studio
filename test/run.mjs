// Test nhanh phần lõi: tạo PDF mẫu rồi chạy qua từng công cụ.
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import {
  parseRanges, mergePdfs, splitPdf, rotatePdf, deletePages, reorderPages, imagesToPdf,
  watermarkText, addPageNumbers, signPdf, protectPdf, unlockPdf, compressLight, pageCount,
  buildSearchablePdf, cropPdf, nupPdf, flattenForms, removeAnnotations, readMetadata, setMetadata, addBates, stampImage, textToPdf, extractJpegs, replacePagesWithImages,
} from '../src/lib/pdfcore.js';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'fflate';
import { layoutPage, blocksFromText, buildDocx, fixCjkSpaces } from '../src/lib/pdf2doc.js';
import fs from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { tmpdir as __tmpdir } from 'node:os';
import { join as __join } from 'node:path';
const TMP_VN = __join(__tmpdir(), '_vn.pdf');
const TMP_OCR = __join(__tmpdir(), '_ocrpdf.pdf');

const FONT_B = new Uint8Array(fs.readFileSync('public/fonts/NotoSans-Bold.ttf'));
const FONT_R = new Uint8Array(fs.readFileSync('public/fonts/NotoSans-Regular.ttf'));
async function textOf(bytes) {
  const doc = await pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: false }).promise;
  let out = '';
  for (let i = 1; i <= doc.numPages; i++) out += (await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join(' ') + '\n';
  return out.normalize('NFC');
}

async function sample(n, label) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= n; i++) d.addPage([400, 600]).drawText(`${label} trang ${i}`, { x: 50, y: 300, size: 24, font: f });
  return d.save();
}
// PNG 1x1 đỏ
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));

let pass = 0;
const t = async (name, fn) => { try { await fn(); pass++; console.log('  ok  ', name); } catch (e) { console.error('  FAIL', name, '->', e.message); process.exitCode = 1; } };

const A = await sample(5, 'A');
const B = await sample(3, 'B');

await t('parseRanges', () => {
  assert.deepEqual(parseRanges('1-3,5', 5), [0, 1, 2, 4]);
  assert.deepEqual(parseRanges('4-', 5), [3, 4]);
  assert.throws(() => parseRanges('9', 5));
  assert.throws(() => parseRanges('abc', 5));
});
await t('merge', async () => assert.equal(await pageCount(await mergePdfs([A, B])), 8));
await t('split ranges', async () => {
  const r = await splitPdf(A, { mode: 'ranges', ranges: '1-2;4-5' });
  assert.equal(r.length, 2); assert.equal(await pageCount(r[0].bytes), 2);
});
await t('split each', async () => assert.equal((await splitPdf(A, { mode: 'each' })).length, 5));
await t('split every 2', async () => assert.equal((await splitPdf(A, { mode: 'every', every: 2 })).length, 3));
await t('rotate', async () => {
  const d = await PDFDocument.load(await rotatePdf(A, { angle: 90, pages: '1' }));
  assert.equal(d.getPage(0).getRotation().angle, 90);
  assert.equal(d.getPage(1).getRotation().angle, 0);
});
await t('delete', async () => assert.equal(await pageCount(await deletePages(A, '2,4')), 3));
await t('delete all -> error', async () => assert.rejects(() => deletePages(A, '1-5')));
await t('reorder', async () => assert.equal(await pageCount(await reorderPages(A, '5,1-2')), 3));
await t('images->pdf', async () => assert.equal(await pageCount(await imagesToPdf([{ bytes: PNG, type: 'png' }, { bytes: PNG, type: 'png' }])), 2));
await t('watermark (có dấu tiếng Việt)', async () => assert.equal(await pageCount(await watermarkText(A, { text: 'BẢO MẬT – Đã duyệt' })), 5));
await t('page numbers', async () => assert.equal(await pageCount(await addPageNumbers(A, {})), 5));
await t('sign', async () => assert.equal(await pageCount(await signPdf(A, { pngBytes: PNG, page: 0, x: 0.5, y: 0.8, width: 0.2 })), 5));
await t('protect + unlock', async () => {
  const enc = await protectPdf(A, { userPassword: 'abc123' });
  assert.ok(Buffer.from(enc).includes(Buffer.from('/Encrypt')), 'file chưa được mã hóa');
  await assert.rejects(() => pageCount(enc), undefined, 'mở không mật khẩu phải lỗi');
  assert.equal(await pageCount(enc, 'abc123'), 5);
  await assert.rejects(() => unlockPdf(enc, 'sai'));
  const open = await unlockPdf(enc, 'abc123');
  assert.ok(!Buffer.from(open).includes(Buffer.from('/Encrypt')));
  assert.equal(await pageCount(open), 5);
});
await t('compress light', async () => assert.equal(await pageCount(await compressLight(A)), 5));

await t('watermark giữ dấu tiếng Việt (font nhúng)', async () => {
  const out = await watermarkText(A, { text: 'BẢO MẬT – Đã duyệt', fontBytes: FONT_B });
  const txt = await textOf(out);
  assert.ok(txt.includes('BẢO MẬT – Đã duyệt'), 'không tìm thấy chữ có dấu: ' + txt.slice(0, 120));
  assert.ok(out.length < 400000, 'font phải được subset, kích thước: ' + out.length);
});
await t('đánh số trang tiếng Việt (font nhúng)', async () => {
  const txt = await textOf(await addPageNumbers(A, { format: 'Trang {n}/{total} · Ưu tiên', fontBytes: FONT_R }));
  assert.ok(txt.includes('Trang 1/5 · Ưu tiên'), txt.slice(0, 160));
});


const objCount = async (bytes) => [...(await PDFDocument.load(bytes)).context.enumerateIndirectObjects()].length;
await t('xóa trang: dữ liệu trang đã xóa không còn sót trong file', async () => {
  const before = await objCount(A);
  const after = await objCount(await deletePages(A, '2'));
  assert.ok(after <= before - 2, `trước ${before}, sau ${after}`);
});
await t('crop', async () => {
  const d = await PDFDocument.load(await cropPdf(A, { top: 10, bottom: 10, left: 5, right: 5, pages: '1' }));
  const b = d.getPage(0).getCropBox(); assert.ok(Math.abs(b.width - (400 - 2 * 5 * 72 / 25.4)) < 0.01);
  assert.equal(d.getPage(1).getCropBox().width, 400);
  await assert.rejects(() => cropPdf(A, { top: 250 })); // 250mm > chiều cao trang 600pt
});
await t('n-up 2x1 và 2x2', async () => {
  assert.equal(await pageCount(await nupPdf(A, { cols: 2, rows: 1 })), 3);
  assert.equal(await pageCount(await nupPdf(A, { cols: 2, rows: 2, landscape: true, border: true })), 2);
});
await t('flatten form + bỏ chú thích', async () => {
  const d = await PDFDocument.create(); const p = d.addPage([300, 300]);
  const tf = d.getForm().createTextField('ten'); tf.setText('An'); tf.addToPage(p, { x: 20, y: 200, width: 120, height: 24 });
  const r = await flattenForms(await d.save());
  assert.equal(r.fields, 1); assert.equal((await PDFDocument.load(r.bytes)).getForm().getFields().length, 0);
  assert.equal(await pageCount(await removeAnnotations(await d.save())), 1);
});
await t('metadata: ghi rồi đọc lại (tiếng Việt)', async () => {
  const out = await setMetadata(A, { title: 'Báo cáo Đà Nẵng', author: 'Nguyễn Văn A', keywords: 'một, hai' });
  const m = await readMetadata(out);
  assert.equal(m.title, 'Báo cáo Đà Nẵng'); assert.equal(m.author, 'Nguyễn Văn A'); assert.equal(m.keywords, 'một, hai');
});
await t('Bates', async () => {
  const txt = await textOf(await addBates(A, { prefix: 'HS-', start: 7, digits: 4, suffix: '-Đ', fontBytes: FONT_R }));
  assert.ok(txt.includes('HS-0007-Đ') && txt.includes('HS-0011-Đ'), txt.slice(0, 200));
});
await t('stamp ảnh', async () => assert.equal(await pageCount(await stampImage(A, { imgBytes: PNG, type: 'png', position: 'br', pages: '1-2' })), 5));
await t('text/markdown -> PDF giữ tiếng Việt, tự sang trang', async () => {
  const md = '# Tiêu đề Việt\n\n- mục một\n- mục hai\n\n' + Array.from({ length: 120 }, (_, i) => `Dòng số ${i} có chữ Đà Nẵng và rất nhiều từ để kiểm tra việc tự xuống dòng khi quá dài so với bề rộng trang giấy A4`).join('\n');
  const out = await textToPdf(md, { fontBytes: FONT_R, boldBytes: FONT_B });
  assert.ok((await pageCount(out)) >= 3);
  const txt = await textOf(out);
  for (const w of ['Tiêu đề Việt', 'Đà Nẵng', 'mục hai']) assert.ok(txt.includes(w), 'thiếu "' + w + '" trong: ' + JSON.stringify(txt.slice(0, 300)));
});
await t('toàn bộ chữ cái tiếng Việt (mọi dấu) trích ra đúng nguyên văn, cả pdf.js lẫn pdftotext', async () => {
  const bases = 'aăâeêioôơuưy', tones = ['', '̀', '́', '̃', '̉', '̣'];
  const lower = [...bases].flatMap((c) => tones.map((m) => (c + m).normalize('NFC'))).concat('đ');
  const all = lower.join('') + ' ' + lower.join('').toUpperCase();
  const words = 'chuẩn bị, mục hai, cụ thể, thụ động, Nguyễn Văn Ạ, Ở Đây';
  for (const [label, str] of [['bảng chữ cái', all.match(/.{1,12}/g).join(' ')], ['từ thực tế', words]]) {
    const pdf = await textToPdf(str, { fontBytes: FONT_R, boldBytes: FONT_B }); // tự xuống dòng nên không bị tràn khỏi trang
    const got = (await textOf(pdf)).replace(/\s+/g, ' ');
    const want = str.normalize('NFC').replace(/\s+/g, ' ');
    assert.ok(got.includes(want), `pdf.js (${label}):\n got:  ${got.slice(0, 160)}\n want: ${want.slice(0, 160)}`);
    const { spawnSync } = await import('node:child_process');
    if (!spawnSync('pdftotext', ['-v']).error) {
      fs.writeFileSync(TMP_VN, pdf);
      const pt = spawnSync('pdftotext', ['-enc','UTF-8',TMP_VN,'-'], { encoding: 'utf8' }).stdout.normalize('NFC').replace(/\s+/g, ' ');
      assert.ok(pt.includes(want), `pdftotext (${label}):\n got:  ${pt.slice(0, 160)}\n want: ${want.slice(0, 160)}`);
    }
  }
});
await t('flatten form có chữ tiếng Việt vẫn giữ dấu', async () => {
  const d = await PDFDocument.create(); const p = d.addPage([300, 300]);
  const tf = d.getForm().createTextField('ten'); tf.setText('Lê Văn Bị'); tf.addToPage(p, { x: 20, y: 200, width: 160, height: 24 });
  const r = await flattenForms(await d.save(), FONT_R);
  const txt = await textOf(r.bytes);
  assert.ok(txt.includes('Lê Văn Bị'), JSON.stringify(txt));
});
await t('PDF OCR: lớp chữ ẩn có đủ Trung/Nhật/Hàn/Nga/Việt, tìm kiếm được (pdf.js + pdftotext)', async () => {
  const JPG = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64'));
  const texts = ['Chào mừng bạn đến với Việt Nam', '欢迎来到中国北京', '日本語のテキストです', '안녕하세요 한국어입니다', 'Hello 世界 mixed 한국', 'Добро пожаловать'];
  const lines = texts.map((text, i) => ({ text, x0: 50, y0: 60 + i * 70, x1: 50 + Math.min(800, text.length * 40), y1: 110 + i * 70 }));
  const out = await buildSearchablePdf([{ jpeg: JPG, widthPt: 600, heightPt: 600, imgW: 1000, imgH: 1000, lines }], FONT_R);
  const got = (await textOf(out));
  for (const x of texts) assert.ok(got.includes(x), 'pdf.js thiếu: ' + x);
  const { spawnSync } = await import('node:child_process');
  if (!spawnSync('pdftotext', ['-v']).error) {
    fs.writeFileSync(TMP_OCR, out);
    const pt = spawnSync('pdftotext', ['-enc','UTF-8',TMP_OCR,'-'], { encoding: 'utf8' }).stdout;
    for (const x of texts) assert.ok(pt.includes(x), 'pdftotext thiếu: ' + x);
  }
  assert.ok(out.length < 60000, 'font rỗng phải rất nhỏ: ' + out.length);
});
await t('trích ảnh JPEG nhúng', async () => {
  // JPEG tối thiểu hợp lệ 1x1
  const JPG = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64'));
  const d = await PDFDocument.create(); const img = await d.embedJpg(JPG); d.addPage([100, 100]).drawImage(img, { x: 0, y: 0, width: 50, height: 50 });
  const r = await extractJpegs(await d.save()); assert.equal(r.files.length, 1); assert.equal(r.files[0].bytes[0], 0xff);
});
await t('redact: trang bị che mất lớp chữ, trang khác còn nguyên', async () => {
  const jpeg = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64'));
  const out = await replacePagesWithImages(A, { 1: { jpeg, widthPt: 400, heightPt: 600 } });
  assert.equal(await pageCount(out), 5);
  const txt = await textOf(out);
  assert.ok(!txt.includes('A trang 2'), 'chữ trang 2 vẫn còn');
  assert.ok(txt.includes('A trang 1') && txt.includes('A trang 3'));
  assert.ok(await objCount(out) < (await objCount(A)) + 6);
});

const W = 595;
const mk = (str, x, y, size = 11) => ({ str, x, y, w: str.length * size * 0.5, size });
await t('layoutPage: tiêu đề + đoạn + gạch đầu dòng + nối từ', async () => {
  const items = [
    mk('BÁO CÁO TỔNG KẾT', 210, 780, 22),
    mk('Đây là dòng đầu của đoạn thứ nhất, nói về việc xử lý', 60, 720), mk('tài liệu một cách nhanh chóng và chính xác hơn tr-', 60, 706),
    mk('ước đây. Hết đoạn.', 60, 692),
    mk('Đoạn hai bắt đầu sau một khoảng trống lớn hơn.', 60, 650),
    mk('- Mục thứ nhất', 60, 636), mk('- Mục thứ hai', 60, 622),
  ];
  const b = layoutPage(items, W);
  assert.equal(b[0].kind, 'h'); assert.equal(b[0].text, 'BÁO CÁO TỔNG KẾT'); assert.equal(b[0].align, 'center');
  assert.equal(b[1].kind, 'p'); assert.ok(b[1].text.includes('trước đây'), b[1].text);
  assert.ok(b[1].text.startsWith('Đây là dòng đầu') && b[1].text.endsWith('Hết đoạn.'));
  assert.equal(b[2].text, 'Đoạn hai bắt đầu sau một khoảng trống lớn hơn.');
  assert.equal(b.length, 5, JSON.stringify(b.map((x) => x.text)));
});
await t('layoutPage: nhiều mẩu cùng dòng được ghép có khoảng trắng', async () => {
  const b = layoutPage([mk('Xin', 60, 700), mk('chào', 85, 700), mk('thế giới', 120, 700)], W);
  assert.equal(b[0].text, 'Xin chào thế giới');
});
await t('layoutPage lọc ký tự điều khiển (tránh hỏng .docx)', async () => {
  const b = layoutPage([mk('mụ\u0004c một', 60, 700)], W); assert.equal(b[0].text, 'mục một');
});
await t('fixCjkSpaces: bỏ dấu cách giữa chữ Hán/kana, giữ dấu cách Latin và Hangul', async () => {
  assert.equal(fixCjkSpaces('欢迎 来 到 中 国 北京'), '欢迎来到中国北京');
  assert.equal(fixCjkSpaces('日 本 語 の テキ スト です'), '日本語のテキストです');
  assert.equal(fixCjkSpaces('Hello 世 界 world'), 'Hello 世界 world');
  assert.equal(fixCjkSpaces('안녕하세요 한국어 입니다'), '안녕하세요 한국어 입니다');
  assert.equal(fixCjkSpaces('Chào mừng bạn'), 'Chào mừng bạn');
});
await t('blocksFromText tách đoạn OCR', async () => assert.deepEqual(blocksFromText('a\nb\n\nc').map((x) => x.text), ['a b', 'c']));
await t('buildDocx ra file .docx hợp lệ, giữ tiếng Việt', async () => {
  const bytes = await buildDocx([
    { blocks: [{ kind: 'h', level: 1, text: 'Tiêu đề Ấn Độ', size: 20, align: 'center' }, { kind: 'p', level: 0, text: 'Xin chào Việt Nam – Đà Nẵng', size: 11, align: 'left' }], width: 595, height: 842 },
    { blocks: [{ kind: 'p', level: 0, text: 'Trang hai', size: 11, align: 'left' }], width: 595, height: 842 },
  ]);
  const files = unzipSync(bytes);
  assert.ok(files['word/document.xml'], 'thiếu document.xml');
  const xml = strFromU8(files['word/document.xml']);
  for (const w of ['Tiêu đề Ấn Độ', 'Xin chào Việt Nam – Đà Nẵng', 'Trang hai']) assert.ok(xml.includes(w), 'thiếu: ' + w);
  assert.ok(xml.includes('w:pageBreakBefore'), 'thiếu ngắt trang');
});

console.log(`\n${pass} test đạt`);
