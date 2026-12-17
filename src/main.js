import './style.css';
import { PageFlip } from 'page-flip';
import pageFlipRaw from 'page-flip/dist/js/page-flip.browser.js?raw';
import * as core from './lib/pdfcore.js';
import { openDoc, renderToBytes, renderToDataUrl, renderToCanvas, renderPageCanvas, extractTextItems, extractTextBoxes } from './lib/render.js';
import { saveOne, saveResults, readFile, loadAsset } from './lib/io.js';
import { layoutPage, blocksFromText, buildDocx, stripCtl } from './lib/pdf2doc.js';
import { createOcr, ocrCanvas, OCR_LANGS } from './lib/ocr.js';

/* ------------------------------------------------------------------ helpers */
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => (n >= 1048576 ? (n / 1048576).toFixed(2) + ' MB' : (n / 1024).toFixed(1) + ' KB');
const base = (name) => name.replace(/\.[^.]+$/, '');
const errMsg = (e) => {
  if (e && e.name === 'PasswordException') return 'File PDF này có mật khẩu. Hãy dùng công cụ "Mở khóa PDF" trước.';
  return e && e.message ? e.message : String(e);
};

/* ------------------------------------------------------------------ tools */
const LANG_HINT = 'Tick tất cả ngôn ngữ có trong tài liệu — nhận được nhiều thứ tiếng trong cùng một trang. Chỉ tick những thứ thật sự có: tick càng nhiều càng chậm và dễ nhận nhầm.';
const PDF = '.pdf,application/pdf';
const IMG = 'image/*';

const TOOLS = [
  /* ---- Cơ bản ---- */
  { group: 'Cơ bản', id: 'merge', icon: '🔗', title: 'Ghép PDF', desc: 'Gộp nhiều file PDF thành một. Dùng nút ↑ ↓ để sắp xếp thứ tự.',
    accept: PDF, multiple: true, min: 2, fields: [],
    run: async ({ files }) => [{ name: 'ghep.pdf', bytes: await core.mergePdfs(files.map((f) => f.bytes)) }] },

  { group: 'Cơ bản', id: 'split', icon: '✂️', title: 'Tách PDF', desc: 'Cắt PDF theo khoảng trang, từng trang, hoặc mỗi N trang.',
    accept: PDF, fields: [
      { key: 'mode', label: 'Cách tách', type: 'select', options: [['ranges', 'Theo khoảng trang'], ['each', 'Mỗi trang một file'], ['every', 'Mỗi N trang một file']] },
      { key: 'ranges', label: 'Khoảng trang', type: 'text', value: '1-3', hint: 'Ví dụ: 1-3, 5. Dùng dấu ; để tạo nhiều file: 1-3;4-6;7-', showIf: (o) => o.mode === 'ranges' },
      { key: 'every', label: 'Số trang mỗi file', type: 'number', value: 2, min: 1, showIf: (o) => o.mode === 'every' },
    ],
    run: async ({ files, opts }) => {
      const parts = await core.splitPdf(files[0].bytes, opts);
      const b = base(files[0].name);
      return parts.map((p) => ({ name: `${b}-${p.name}`, bytes: p.bytes }));
    }, zipName: 'tach-pdf.zip' },

  { group: 'Cơ bản', id: 'rotate', icon: '🔄', title: 'Xoay trang', desc: 'Xoay toàn bộ hoặc một số trang nhất định.',
    accept: PDF, fields: [
      { key: 'angle', label: 'Góc xoay', type: 'select', options: [['90', '90° theo chiều kim đồng hồ'], ['180', '180°'], ['270', '90° ngược chiều kim đồng hồ']] },
      { key: 'pages', label: 'Trang cần xoay', type: 'text', value: '', hint: 'Để trống = tất cả. Ví dụ: 1-3, 5' },
    ],
    run: async ({ files, opts }) => [{ name: `${base(files[0].name)}-xoay.pdf`, bytes: await core.rotatePdf(files[0].bytes, { angle: +opts.angle, pages: opts.pages.trim() || null }) }] },

  { group: 'Cơ bản', id: 'delete', icon: '🗑️', title: 'Xóa trang', desc: 'Loại bỏ các trang không cần thiết.',
    accept: PDF, fields: [{ key: 'pages', label: 'Trang cần xóa', type: 'text', value: '', hint: 'Ví dụ: 2, 4-6' }],
    run: async ({ files, opts }) => [{ name: `${base(files[0].name)}-da-xoa.pdf`, bytes: await core.deletePages(files[0].bytes, opts.pages) }] },

  { group: 'Cơ bản', id: 'reorder', icon: '🔀', title: 'Sắp xếp / trích trang', desc: 'Nhập thứ tự trang mới. Có thể lặp trang hoặc bỏ trang.',
    accept: PDF, fields: [{ key: 'order', label: 'Thứ tự mới', type: 'text', value: '', hint: 'Ví dụ: 3, 1-2, 5 (trang nào không nhập sẽ bị bỏ)' }],
    run: async ({ files, opts }) => [{ name: `${base(files[0].name)}-sap-xep.pdf`, bytes: await core.reorderPages(files[0].bytes, opts.order) }] },

  { group: 'Cơ bản', id: 'img2pdf', icon: '🖼️', title: 'Ảnh → PDF', desc: 'Ghép nhiều ảnh (JPG, PNG, WebP…) thành một file PDF.',
    accept: IMG, multiple: true, min: 1, images: true, fields: [],
    run: async ({ files }) => {
      const list = [];
      for (const f of files) list.push(await toEmbeddable(f));
      return [{ name: 'anh-sang-pdf.pdf', bytes: await core.imagesToPdf(list) }];
    } },

  { group: 'Cơ bản', id: 'pdf2img', icon: '📷', title: 'PDF → Ảnh', desc: 'Xuất mỗi trang thành một ảnh PNG hoặc JPG.',
    accept: PDF, fields: [
      { key: 'format', label: 'Định dạng', type: 'select', options: [['png', 'PNG (nét, nặng hơn)'], ['jpg', 'JPG (nhẹ hơn)']] },
      { key: 'dpi', label: 'Độ phân giải', type: 'select', options: [['96', '96 DPI (xem màn hình)'], ['150', '150 DPI'], ['300', '300 DPI (in ấn)']], value: '150' },
    ],
    run: async ({ files, opts, progress }) => {
      const doc = await openDoc(files[0].bytes);
      const out = [];
      const png = opts.format === 'png';
      for (let i = 1; i <= doc.numPages; i++) {
        progress(i - 1, doc.numPages, `Đang xuất trang ${i}/${doc.numPages}`);
        const r = await renderToBytes(doc, i, { scale: +opts.dpi / 72, type: png ? 'image/png' : 'image/jpeg', quality: 0.92 });
        out.push({ name: `${base(files[0].name)}-trang-${String(i).padStart(3, '0')}.${png ? 'png' : 'jpg'}`, bytes: r.bytes, mime: png ? 'image/png' : 'image/jpeg' });
      }
      return out;
    }, zipName: 'pdf-sang-anh.zip' },


  /* ---- Chuyển đổi ---- */
  { group: 'Chuyển đổi', id: 'pdf2word', icon: '📝', title: 'PDF → Word', desc: 'Chuyển PDF thành file .docx chỉnh sửa được: giữ tiêu đề, đoạn văn, căn giữa. Trang scan (chỉ là ảnh) sẽ tự nhận chữ bằng OCR. Bảng, cột và hình ảnh không được giữ nguyên.',
    accept: PDF, fields: [
      { key: 'ocr', label: 'Trang scan (không có chữ)', type: 'select', options: [['auto', 'Tự nhận chữ bằng OCR'], ['off', 'Bỏ qua']] },
      { key: 'lang', label: 'Ngôn ngữ trong tài liệu (OCR)', type: 'multi', options: OCR_LANGS, value: ['vie'], hint: LANG_HINT, showIf: (o) => o.ocr === 'auto' },
    ],
    run: async ({ files, opts, progress }) => {
      const f = files[0];
      const doc = await openDoc(f.bytes);
      const pages = [];
      let worker = null, ocrPages = 0, empty = 0, cur = 0;
      try {
        for (let i = 1; i <= doc.numPages; i++) {
          progress(i - 1, doc.numPages, `Đang đọc trang ${i}/${doc.numPages}`);
          const { items, width, height } = await extractTextItems(doc, i);
          let blocks = layoutPage(items, width);
          if (items.length < 3 && opts.ocr === 'auto') {
            if (!worker) worker = await createOcr(opts.lang, (m) => { if (m.status === 'recognizing text') progress(cur + m.progress, doc.numPages, `OCR trang ${cur + 1}/${doc.numPages}`); });
            cur = i - 1;
            const { canvas } = await renderPageCanvas(doc, i, 200 / 72);
            blocks = blocksFromText((await ocrCanvas(worker, canvas)).text);
            canvas.width = canvas.height = 0;
            ocrPages++;
          }
          if (!blocks.length) empty++;
          pages.push({ blocks, width, height });
        }
      } finally { await worker?.terminate(); }
      const bytes = await buildDocx(pages);
      const notes = [];
      if (ocrPages) notes.push(`${ocrPages} trang scan được nhận chữ bằng OCR — nên đọc lại vì OCR có thể sai dấu.`);
      if (empty) notes.push(`${empty} trang không có chữ nào để chuyển.`);
      return { results: [{ name: `${base(f.name)}.docx`, bytes, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }], note: notes.join('\n') };
    } },

  { group: 'Chuyển đổi', id: 'ocr', icon: '🔍', title: 'OCR (nhận chữ)', desc: 'Biến PDF scan hoặc ảnh chụp thành PDF tìm kiếm / chọn / copy được, hoặc xuất ra file .txt. Chạy offline, hỗ trợ tiếng Việt.',
    accept: PDF + ',' + IMG, multiple: true, min: 1, anyDoc: true, fields: [
      { key: 'lang', label: 'Ngôn ngữ trong tài liệu', type: 'multi', options: OCR_LANGS, value: ['vie'], hint: LANG_HINT },
      { key: 'dpi', label: 'Độ nét khi quét', type: 'select', options: [['150', '150 DPI (nhanh)'], ['200', '200 DPI'], ['300', '300 DPI (chữ nhỏ, chậm hơn)']], value: '200' },
      { key: 'output', label: 'Kết quả', type: 'select', options: [['pdf', 'PDF tìm kiếm được'], ['txt', 'File văn bản .txt'], ['both', 'Cả hai (nén zip)']] },
    ],
    run: async ({ files, opts, progress }) => {
      let total = 0;
      const docs = [];
      for (const f of files) {
        if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') { const d = await openDoc(f.bytes); docs.push({ f, d }); total += d.numPages; }
        else { docs.push({ f }); total += 1; }
      }
      let done = 0;
      const worker = await createOcr(opts.lang, (m) => { if (m.status === 'recognizing text') progress(done + m.progress, total, `Đang nhận chữ ${done + 1}/${total}`); else if (m.status && m.progress != null) progress(done, total, 'Đang nạp dữ liệu ngôn ngữ…'); });
      const pages = [], texts = [];
      const jpeg = async (canvas) => new Uint8Array(await (await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.72))).arrayBuffer());
      try {
        for (const { f, d } of docs) {
          if (d) {
            for (let i = 1; i <= d.numPages; i++) {
              const { canvas, widthPt, heightPt } = await renderPageCanvas(d, i, +opts.dpi / 72);
              const r = await ocrCanvas(worker, canvas);
              pages.push({ jpeg: await jpeg(canvas), widthPt, heightPt, imgW: canvas.width, imgH: canvas.height, lines: r.lines });
              texts.push(r.text.trim());
              canvas.width = canvas.height = 0; done++;
            }
          } else {
            const bmp = await createImageBitmap(new Blob([f.bytes]));
            const canvas = document.createElement('canvas');
            canvas.width = bmp.width; canvas.height = bmp.height;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(bmp, 0, 0);
            const r = await ocrCanvas(worker, canvas);
            pages.push({ jpeg: await jpeg(canvas), widthPt: bmp.width * 72 / 150, heightPt: bmp.height * 72 / 150, imgW: bmp.width, imgH: bmp.height, lines: r.lines });
            texts.push(r.text.trim()); done++;
          }
        }
      } finally { await worker.terminate(); }
      const name = base(files[0].name) + (files.length > 1 ? '-gop' : '');
      const results = [];
      if (opts.output !== 'txt') results.push({ name: `${name}-ocr.pdf`, bytes: await core.buildSearchablePdf(pages, await loadAsset('fonts/NotoSans-Regular.ttf')) });
      if (opts.output !== 'pdf') results.push({ name: `${name}-ocr.txt`, bytes: new TextEncoder().encode(texts.map((t, i) => `--- Trang ${i + 1} ---\n${t}`).join('\n\n')), mime: 'text/plain' });
      const chars = texts.join('').length;
      return { results, note: `Đã nhận ${chars.toLocaleString('vi-VN')} ký tự từ ${pages.length} trang. OCR có thể sai ở chữ mờ hoặc dấu — hãy kiểm tra lại.`, ...(chars === 0 ? { warn: 'Không nhận được chữ nào. Thử tăng độ nét hoặc đổi ngôn ngữ.' } : {}) };
    }, zipName: 'ocr.zip' },

  { group: 'Chỉnh sửa', id: 'watermark', icon: '💧', title: 'Watermark', desc: 'Đóng dấu chữ mờ lên mọi trang. Hỗ trợ đầy đủ tiếng Việt có dấu.',
    accept: PDF, fields: [
      { key: 'text', label: 'Nội dung', type: 'text', value: 'BẢO MẬT' },
      { key: 'size', label: 'Cỡ chữ', type: 'number', value: 60, min: 8, max: 200 },
      { key: 'opacity', label: 'Độ đậm (%)', type: 'range', value: 25, min: 5, max: 80 },
      { key: 'angle', label: 'Góc nghiêng (°)', type: 'number', value: 45, min: -90, max: 90 },
      { key: 'color', label: 'Màu', type: 'color', value: '#888888' },
    ],
    run: async ({ files, opts }) => {
      if (!opts.text.trim()) throw new Error('Chưa nhập nội dung watermark.');
      return [{ name: `${base(files[0].name)}-watermark.pdf`, bytes: await core.watermarkText(files[0].bytes, { text: opts.text, size: +opts.size, opacity: opts.opacity / 100, angle: +opts.angle, color: opts.color, fontBytes: await loadAsset('fonts/NotoSans-Bold.ttf') }) }];
    } },

  { group: 'Chỉnh sửa', id: 'pagenum', icon: '🔢', title: 'Đánh số trang', desc: 'Thêm số trang ở giữa chân trang.',
    accept: PDF, fields: [
      { key: 'format', label: 'Định dạng', type: 'text', value: '{n} / {total}', hint: '{n} = số trang, {total} = tổng số trang. Ví dụ: Trang {n}/{total}' },
      { key: 'size', label: 'Cỡ chữ', type: 'number', value: 10, min: 6, max: 30 },
    ],
    run: async ({ files, opts }) => [{ name: `${base(files[0].name)}-danh-so.pdf`, bytes: await core.addPageNumbers(files[0].bytes, { format: opts.format, size: +opts.size, fontBytes: await loadAsset('fonts/NotoSans-Regular.ttf') }) }] },

  { group: 'Chỉnh sửa', id: 'metadata', icon: '🧹', title: 'Xóa metadata', desc: 'Xóa tiêu đề, tác giả, công cụ tạo… khỏi thông tin file.',
    accept: PDF, fields: [],
    run: async ({ files }) => [{ name: `${base(files[0].name)}-sach.pdf`, bytes: await core.stripMetadata(files[0].bytes) }] },


  /* ===== Bổ sung theo Stirling-PDF ===== */
  { group: 'Cơ bản', id: 'nup', icon: '🗂️', title: 'Nhiều trang / tờ', desc: 'Xếp 2, 4, 6, 9… trang lên một tờ (tiết kiệm giấy khi in, làm tài liệu phát tay).',
    accept: PDF, fields: [
      { key: 'cols', label: 'Số cột', type: 'number', value: 2, min: 1, max: 6 },
      { key: 'rows', label: 'Số hàng', type: 'number', value: 1, min: 1, max: 6 },
      { key: 'size', label: 'Khổ giấy mỗi tờ', type: 'select', options: [['a4', 'A4'], ['original', 'Theo trang đầu tiên']] },
      { key: 'landscape', label: 'Giấy nằm ngang (chỉ với A4)', type: 'checkbox', value: true },
      { key: 'margin', label: 'Lề (mm)', type: 'number', value: 10, min: 0, max: 40 },
      { key: 'gap', label: 'Khoảng cách giữa các trang (mm)', type: 'number', value: 5, min: 0, max: 30 },
      { key: 'border', label: 'Kẻ viền quanh mỗi trang', type: 'checkbox', value: true },
    ],
    run: async ({ files, opts }) => [{ name: `${base(files[0].name)}-${opts.cols}x${opts.rows}.pdf`, bytes: await core.nupPdf(files[0].bytes, { ...opts, cols: Math.max(1, opts.cols | 0), rows: Math.max(1, opts.rows | 0) }) }] },

  { group: 'Cơ bản', id: 'blank', icon: '⬜', title: 'Xóa trang trắng', desc: 'Tự phát hiện và loại các trang trắng (thường gặp khi scan hai mặt).',
    accept: PDF, fields: [
      { key: 'level', label: 'Độ nhạy', type: 'select', value: '0.0002', options: [['0.00002', 'Nghiêm ngặt — chỉ trang trắng hoàn toàn'], ['0.0002', 'Bình thường — bỏ qua vài chấm/nhiễu nhỏ'], ['0.002', 'Lỏng — cả trang chỉ có số trang hoặc dòng chữ nhỏ']] },
    ],
    run: async ({ files, opts, progress }) => {
      const doc = await openDoc(files[0].bytes);
      const blank = [];
      for (let i = 1; i <= doc.numPages; i++) {
        progress(i - 1, doc.numPages, `Đang kiểm tra trang ${i}/${doc.numPages}`);
        const { canvas } = await renderPageCanvas(doc, i, 0.4);
        const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        let dark = 0;
        for (let p = 0; p < d.length; p += 4) if (d[p] * 0.3 + d[p + 1] * 0.59 + d[p + 2] * 0.11 < 225) dark++;
        if (dark / (d.length / 4) <= +opts.level) blank.push(i);
        canvas.width = canvas.height = 0;
      }
      if (!blank.length) return { results: [], warn: 'Không tìm thấy trang trắng nào. Thử tăng độ nhạy.' };
      if (blank.length === doc.numPages) throw new Error('Tất cả các trang đều bị coi là trắng — hãy giảm độ nhạy.');
      return { results: [{ name: `${base(files[0].name)}-bo-trang-trang.pdf`, bytes: await core.deletePages(files[0].bytes, blank.join(',')) }], note: `Đã xóa ${blank.length} trang trắng: ${blank.join(', ')}` };
    } },

  { group: 'Chỉnh sửa', id: 'crop', icon: '📐', title: 'Cắt lề (Crop)', desc: 'Cắt bớt lề trắng hoặc phần thừa quanh trang. Nội dung gốc vẫn còn trong file, chỉ ẩn khỏi vùng hiển thị.',
    accept: PDF, fields: [
      { key: 'top', label: 'Cắt trên (mm)', type: 'number', value: 10, min: 0 }, { key: 'bottom', label: 'Cắt dưới (mm)', type: 'number', value: 10, min: 0 },
      { key: 'left', label: 'Cắt trái (mm)', type: 'number', value: 10, min: 0 }, { key: 'right', label: 'Cắt phải (mm)', type: 'number', value: 10, min: 0 },
      { key: 'pages', label: 'Trang áp dụng', type: 'text', value: '', hint: 'Để trống = tất cả' },
    ],
    run: async ({ files, opts }) => [{ name: `${base(files[0].name)}-cat-le.pdf`, bytes: await core.cropPdf(files[0].bytes, { ...opts, pages: opts.pages.trim() || null }) }] },

  { group: 'Chỉnh sửa', id: 'metaedit', icon: '🏷️', title: 'Sửa metadata', desc: 'Xem và sửa tiêu đề, tác giả, chủ đề, từ khóa của file PDF.',
    accept: PDF, extra: mountMeta, fields: [
      { key: 'title', label: 'Tiêu đề', type: 'text', value: '' }, { key: 'author', label: 'Tác giả', type: 'text', value: '' },
      { key: 'subject', label: 'Chủ đề', type: 'text', value: '' }, { key: 'keywords', label: 'Từ khóa (cách nhau bằng dấu phẩy)', type: 'text', value: '' },
      { key: 'creator', label: 'Phần mềm tạo', type: 'text', value: '' }, { key: 'producer', label: 'Phần mềm xuất', type: 'text', value: '' },
    ],
    run: async ({ files, opts }) => [{ name: `${base(files[0].name)}-metadata.pdf`, bytes: await core.setMetadata(files[0].bytes, opts) }] },

  { group: 'Chỉnh sửa', id: 'bates', icon: '#️⃣', title: 'Đánh số Bates', desc: 'Đánh số thứ tự liên tục kèm tiền tố/hậu tố (hồ sơ pháp lý, bằng chứng), ví dụ HS-000001.',
    accept: PDF, fields: [
      { key: 'prefix', label: 'Tiền tố', type: 'text', value: 'HS-' }, { key: 'start', label: 'Bắt đầu từ số', type: 'number', value: 1, min: 0 },
      { key: 'digits', label: 'Số chữ số (đệm 0)', type: 'number', value: 6, min: 1, max: 10 }, { key: 'suffix', label: 'Hậu tố', type: 'text', value: '' },
      { key: 'position', label: 'Vị trí', type: 'select', options: [['br', 'Dưới bên phải'], ['bc', 'Dưới giữa'], ['bl', 'Dưới bên trái']] },
      { key: 'size', label: 'Cỡ chữ', type: 'number', value: 10, min: 6, max: 24 },
    ],
    run: async ({ files, opts }) => [{ name: `${base(files[0].name)}-bates.pdf`, bytes: await core.addBates(files[0].bytes, { ...opts, start: opts.start | 0, digits: opts.digits | 0, fontBytes: await loadAsset('fonts/NotoSans-Regular.ttf') }) }] },

  { group: 'Chỉnh sửa', id: 'stamp', icon: '🖼️', title: 'Đóng dấu ảnh / logo', desc: 'Chèn logo, con dấu hoặc ảnh lên các trang với độ trong suốt tùy chọn.',
    accept: PDF, extra: mountStamp, fields: [
      { key: 'position', label: 'Vị trí', type: 'select', options: [['mc', 'Giữa trang'], ['tl', 'Trên trái'], ['tr', 'Trên phải'], ['bl', 'Dưới trái'], ['br', 'Dưới phải']] },
      { key: 'widthPct', label: 'Chiều rộng ảnh (% khổ trang)', type: 'range', value: 30, min: 5, max: 100 },
      { key: 'opacity', label: 'Độ đậm (%)', type: 'range', value: 60, min: 5, max: 100 },
      { key: 'pages', label: 'Trang áp dụng', type: 'text', value: '', hint: 'Để trống = tất cả' },
    ] },

  { group: 'Chỉnh sửa', id: 'flatten', icon: '🧊', title: 'Làm phẳng form', desc: 'Biến các ô điền (form) thành nội dung cố định, không sửa được nữa — dùng sau khi điền xong để gửi đi.',
    accept: PDF, fields: [],
    run: async ({ files }) => {
      const r = await core.flattenForms(files[0].bytes, await loadAsset('fonts/NotoSans-Regular.ttf'));
      if (!r.fields) return { results: [], warn: 'File này không có ô điền (form) nào để làm phẳng.' };
      return { results: [{ name: `${base(files[0].name)}-phang.pdf`, bytes: r.bytes }], note: `Đã làm phẳng ${r.fields} ô.` };
    } },

  { group: 'Chỉnh sửa', id: 'rmannot', icon: '💬', title: 'Xóa chú thích', desc: 'Gỡ toàn bộ bình luận, highlight, ghi chú, liên kết… khỏi PDF.',
    accept: PDF, fields: [],
    run: async ({ files }) => [{ name: `${base(files[0].name)}-khong-chu-thich.pdf`, bytes: await core.removeAnnotations(files[0].bytes) }],
    note: 'Dấu bookmark/mục lục của file gốc không được giữ lại.' },

  { group: 'Chuyển đổi', id: 'gray', icon: '⚫', title: 'PDF trắng đen', desc: 'Chuyển PDF màu thành thang xám để in tiết kiệm mực. Trang được chuyển thành ảnh nên không chọn/copy chữ được.',
    accept: PDF, fields: [{ key: 'dpi', label: 'Độ nét', type: 'select', value: '150', options: [['100', '100 DPI (nhỏ)'], ['150', '150 DPI'], ['200', '200 DPI (nét)']] }],
    run: async ({ files, opts, progress }) => {
      const doc = await openDoc(files[0].bytes);
      const pages = [];
      for (let i = 1; i <= doc.numPages; i++) {
        progress(i - 1, doc.numPages, `Đang chuyển trang ${i}/${doc.numPages}`);
        const { canvas, widthPt, heightPt } = await renderPageCanvas(doc, i, +opts.dpi / 72);
        const ctx = canvas.getContext('2d');
        const im = ctx.getImageData(0, 0, canvas.width, canvas.height), d = im.data;
        for (let p = 0; p < d.length; p += 4) { const g = (d[p] * 0.299 + d[p + 1] * 0.587 + d[p + 2] * 0.114) | 0; d[p] = d[p + 1] = d[p + 2] = g; }
        ctx.putImageData(im, 0, 0);
        const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.8));
        pages.push({ bytes: new Uint8Array(await blob.arrayBuffer()), width: widthPt, height: heightPt });
        canvas.width = canvas.height = 0;
      }
      const out = await core.buildFromJpegPages(pages);
      return { results: [{ name: `${base(files[0].name)}-trang-den.pdf`, bytes: out }], note: `${fmt(files[0].bytes.length)} → ${fmt(out.length)}` };
    } },

  { group: 'Chuyển đổi', id: 'pdf2txt', icon: '📃', title: 'PDF → Văn bản', desc: 'Trích toàn bộ chữ ra file .txt (giữ tiêu đề, đoạn). Trang scan không có chữ — hãy dùng công cụ OCR.',
    accept: PDF, fields: [],
    run: async ({ files, progress }) => {
      const doc = await openDoc(files[0].bytes);
      const out = [], empty = [];
      for (let i = 1; i <= doc.numPages; i++) {
        progress(i - 1, doc.numPages, `Đang đọc trang ${i}/${doc.numPages}`);
        const { items, width } = await extractTextItems(doc, i);
        const blocks = layoutPage(items, width);
        if (!blocks.length) empty.push(i);
        out.push(`--- Trang ${i} ---\n` + blocks.map((b) => stripCtl(b.text)).join('\n\n'));
      }
      if (empty.length === doc.numPages) return { results: [], warn: 'PDF này không có lớp chữ (có thể là bản scan). Hãy dùng công cụ OCR.' };
      return { results: [{ name: `${base(files[0].name)}.txt`, bytes: new TextEncoder().encode(out.join('\n\n')), mime: 'text/plain' }], note: empty.length ? `Trang không có chữ (có thể là scan): ${empty.join(', ')}` : '' };
    } },

  { group: 'Chuyển đổi', id: 'txt2pdf', icon: '📄', title: 'Văn bản / Markdown → PDF', desc: 'Chuyển file .txt hoặc .md thành PDF A4 (hỗ trợ tiêu đề #, gạch đầu dòng, tiếng Việt có dấu). Chỉ dựng định dạng cơ bản — không có bảng, ảnh, code block.',
    accept: '.txt,.md,.markdown,text/plain,text/markdown', exts: /\.(txt|md|markdown)$/i, extsLabel: 'file .txt hoặc .md', fields: [
      { key: 'size', label: 'Cỡ chữ', type: 'select', value: '11', options: [['10', '10'], ['11', '11'], ['12', '12'], ['14', '14']] },
    ],
    run: async ({ files, opts }) => [{ name: `${base(files[0].name)}.pdf`, bytes: await core.textToPdf(new TextDecoder('utf-8').decode(files[0].bytes), { size: +opts.size, fontBytes: await loadAsset('fonts/NotoSans-Regular.ttf'), boldBytes: await loadAsset('fonts/NotoSans-Bold.ttf') }) }] },

  { group: 'Chuyển đổi', id: 'extractimg', icon: '🏞️', title: 'Trích ảnh từ PDF', desc: 'Lấy nguyên bản các ảnh JPEG nhúng trong PDF (không giảm chất lượng). Ảnh dạng khác (PNG, scan nén kiểu khác) chưa hỗ trợ — dùng "PDF → Ảnh" để xuất cả trang.',
    accept: PDF, fields: [],
    run: async ({ files }) => {
      const r = await core.extractJpegs(files[0].bytes);
      if (!r.files.length) return { results: [], warn: `Không có ảnh JPEG nhúng nào${r.skipped ? ` (có ${r.skipped} ảnh dạng khác chưa hỗ trợ)` : ''}.` };
      return { results: r.files, note: r.skipped ? `Bỏ qua ${r.skipped} ảnh dạng khác (không phải JPEG).` : '' };
    }, zipName: 'anh-trich-xuat.zip' },

  { group: 'Bảo mật & Ký', id: 'redact', icon: '⬛', title: 'Che thông tin (Redact)', desc: 'Che vĩnh viễn thông tin nhạy cảm: tìm theo chữ hoặc kéo chuột vẽ vùng che. Trang có vùng che được chuyển thành ảnh nên chữ bên dưới bị xóa thật, không khôi phục được.',
    accept: PDF, fields: [], runLabel: 'Che và lưu', extra: mountRedact },

  /* ---- Nén ---- */
  { group: 'Tối ưu', id: 'compress', icon: '🗜️', title: 'Nén PDF', desc: 'Giảm dung lượng file. "Nhẹ" giữ nguyên chữ; "Mạnh" chuyển trang thành ảnh nén nên nhỏ hơn nhiều nhưng không chọn/copy được chữ.',
    accept: PDF, fields: [
      { key: 'mode', label: 'Mức nén', type: 'select', options: [['light', 'Nhẹ — giữ chữ & vector (giảm ít)'], ['strong', 'Mạnh — chuyển thành ảnh (giảm nhiều)']] },
      { key: 'dpi', label: 'Độ nét', type: 'select', options: [['72', '72 DPI (nhỏ nhất)'], ['100', '100 DPI'], ['130', '130 DPI'], ['150', '150 DPI (nét)']], value: '100', showIf: (o) => o.mode === 'strong' },
      { key: 'quality', label: 'Chất lượng JPEG (%)', type: 'range', value: 60, min: 20, max: 95, showIf: (o) => o.mode === 'strong' },
    ],
    run: async ({ files, opts, progress }) => {
      const f = files[0];
      let out;
      if (opts.mode === 'light') out = await core.compressLight(f.bytes);
      else {
        const doc = await openDoc(f.bytes);
        const pages = [];
        for (let i = 1; i <= doc.numPages; i++) {
          progress(i - 1, doc.numPages, `Đang nén trang ${i}/${doc.numPages}`);
          const r = await renderToBytes(doc, i, { scale: +opts.dpi / 72, type: 'image/jpeg', quality: opts.quality / 100 });
          pages.push({ bytes: r.bytes, width: r.widthPt, height: r.heightPt });
        }
        out = await core.buildFromJpegPages(pages);
      }
      if (out.length >= f.bytes.length) {
        return { results: [], warn: `Kết quả (${fmt(out.length)}) không nhỏ hơn bản gốc (${fmt(f.bytes.length)}), nên không lưu. ${opts.mode === 'light' ? 'Thử mức "Mạnh".' : 'Thử giảm độ nét hoặc chất lượng.'}` };
      }
      const pct = Math.round((1 - out.length / f.bytes.length) * 100);
      return { results: [{ name: `${base(f.name)}-nen.pdf`, bytes: out }], note: `${fmt(f.bytes.length)} → ${fmt(out.length)} (giảm ${pct}%)` };
    } },

  /* ---- Flipbook ---- */
  { group: 'Flipbook', id: 'flipbook', icon: '📖', title: 'Flipbook 3D', desc: 'Xem PDF như một cuốn sách lật trang 3D, và xuất thành 1 file HTML để gửi cho người khác.',
    accept: PDF, noRun: true, fields: [
      { key: 'dpi', label: 'Chất lượng trang', type: 'select', options: [['1', 'Thấp (file HTML nhỏ)'], ['1.5', 'Vừa'], ['2', 'Cao (file HTML lớn)']], value: '1.5' },
      { key: 'cover', label: 'Trang đầu là bìa (hiển thị riêng)', type: 'checkbox', value: true },
    ],
    extra: mountFlipbook },

  /* ---- Bảo mật ---- */
  { group: 'Bảo mật & Ký', id: 'sign', icon: '✍️', title: 'Ký PDF', desc: 'Vẽ chữ ký, bấm lên trang để chọn vị trí rồi chèn vào PDF.',
    accept: PDF, fields: [], runLabel: 'Ký và lưu', extra: mountSign },

  { group: 'Bảo mật & Ký', id: 'protect', icon: '🔒', title: 'Đặt mật khẩu', desc: 'Mã hóa PDF bằng mật khẩu (AES-256) và giới hạn quyền.',
    accept: PDF, fields: [
      { key: 'userPassword', label: 'Mật khẩu mở file', type: 'password', value: '' },
      { key: 'ownerPassword', label: 'Mật khẩu quản trị (không bắt buộc)', type: 'password', value: '', hint: 'Dùng để đổi quyền sau này. Để trống sẽ tự tạo.' },
      { key: 'allowPrint', label: 'Cho phép in', type: 'checkbox', value: true },
      { key: 'allowCopy', label: 'Cho phép sao chép nội dung', type: 'checkbox', value: false },
      { key: 'allowModify', label: 'Cho phép chỉnh sửa', type: 'checkbox', value: false },
    ],
    run: async ({ files, opts }) => [{ name: `${base(files[0].name)}-mat-khau.pdf`, bytes: await core.protectPdf(files[0].bytes, opts) }],
    note: 'Hãy nhớ mật khẩu — không thể khôi phục nếu quên.' },

  { group: 'Bảo mật & Ký', id: 'unlock', icon: '🔓', title: 'Mở khóa PDF', desc: 'Gỡ mật khẩu khỏi PDF của bạn (cần biết mật khẩu hiện tại).',
    accept: PDF, fields: [{ key: 'password', label: 'Mật khẩu hiện tại', type: 'password', value: '' }],
    run: async ({ files, opts }) => {
      if (!opts.password) throw new Error('Cần nhập mật khẩu hiện tại.');
      return [{ name: `${base(files[0].name)}-mo-khoa.pdf`, bytes: await core.unlockPdf(files[0].bytes, opts.password) }];
    } },
];

/* ------------------------------------------------------------------ state + shell */
const state = { tool: null, files: [], cleanup: null };

function renderSidebar() {
  const groups = [...new Set(TOOLS.map((t) => t.group))];
  $('#sidebar').innerHTML =
    `<div class="brand">📄 <div>PDF <span>Studio</span></div></div>` +
    groups.map((g) => `<div class="group">${esc(g)}</div>` +
      TOOLS.filter((t) => t.group === g).map((t) =>
        `<button class="tool-btn ${state.tool && state.tool.id === t.id ? 'active' : ''}" data-id="${t.id}"><span class="ic">${t.icon}</span>${esc(t.title)}</button>`).join('')).join('');
  document.querySelectorAll('.tool-btn').forEach((b) => (b.onclick = () => selectTool(b.dataset.id)));
}

function selectTool(id) {
  if (state.cleanup) { state.cleanup(); state.cleanup = null; }
  state.tool = TOOLS.find((t) => t.id === id);
  state.tool._inst = null; // dựng lại trạng thái sạch mỗi lần mở công cụ
  state.files = [];
  renderSidebar();
  renderTool();
}

function fieldHtml(f) {
  const id = `opt-${f.key}`;
  let ctl;
  if (f.type === 'select') ctl = `<select id="${id}">${f.options.map(([v, l]) => `<option value="${v}" ${String(f.value ?? f.options[0][0]) === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  else if (f.type === 'multi') {
    const on = new Set(f.value || []);
    ctl = `<div id="${id}" class="multi">${f.options.map(([v, l]) => `<label class="check"><input type="checkbox" data-multi="${f.key}" value="${v}" ${on.has(v) ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</div>`;
  } else if (f.type === 'checkbox') return `<div class="field" data-field="${f.key}"><label class="check"><input type="checkbox" id="${id}" ${f.value ? 'checked' : ''}> ${esc(f.label)}</label></div>`;
  else if (f.type === 'range') ctl = `<input type="range" id="${id}" min="${f.min}" max="${f.max}" value="${f.value}"><span class="hint" id="${id}-v">${f.value}</span>`;
  else ctl = `<input type="${f.type}" id="${id}" value="${esc(f.value ?? '')}" ${f.min != null ? `min="${f.min}"` : ''} ${f.max != null ? `max="${f.max}"` : ''}>`;
  return `<div class="field" data-field="${f.key}"><label for="${id}">${esc(f.label)}</label>${ctl}${f.hint ? `<div class="hint">${esc(f.hint)}</div>` : ''}</div>`;
}

function readOpts(tool) {
  const o = {};
  for (const f of tool.fields) {
    const el = $(`#opt-${f.key}`);
    if (f.type === 'multi') { o[f.key] = [...el.querySelectorAll('input:checked')].map((i) => i.value).join('+'); continue; }
    o[f.key] = f.type === 'checkbox' ? el.checked : f.type === 'range' || f.type === 'number' ? Number(el.value) : el.value;
  }
  return o;
}

function renderTool() {
  const t = state.tool;
  $('#main').innerHTML = `
    <div class="wrap">
      <h1>${t.icon} ${esc(t.title)}</h1>
      <p class="desc">${esc(t.desc)}</p>
      <div class="drop" id="drop"><b>Kéo thả ${t.extsLabel || (t.images ? 'ảnh' : t.anyDoc ? 'file PDF hoặc ảnh' : 'file PDF')} vào đây</b>hoặc bấm để chọn${t.multiple ? ' (chọn được nhiều file)' : ''}
        <input type="file" id="picker" hidden accept="${t.accept}" ${t.multiple ? 'multiple' : ''}></div>
      <ul class="files" id="files"></ul>
      <div id="extra"></div>
      ${t.fields.length ? `<div class="card" id="opts" style="margin-top:16px">${t.fields.map(fieldHtml).join('')}</div>` : ''}
      ${t.noRun ? '' : `<div class="row" style="margin-top:16px"><button class="btn" id="run">${esc(t.runLabel || 'Thực hiện')}</button></div>`}
      <div class="progress" id="progress"><i></i></div>
      <div class="status" id="status"></div>
    </div>`;

  const drop = $('#drop'), picker = $('#picker');
  drop.onclick = () => picker.click();
  picker.onchange = () => addFiles([...picker.files]);
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); addFiles([...e.dataTransfer.files]); };

  const applyShowIf = () => {
    const o = t.fields.length ? readOpts(t) : {};
    t.fields.forEach((f) => { if (f.showIf) $(`[data-field="${f.key}"]`).style.display = f.showIf(o) ? '' : 'none'; });
  };
  t.fields.forEach((f) => {
    const el = $(`#opt-${f.key}`);
    el.addEventListener('input', () => { if (f.type === 'range') $(`#opt-${f.key}-v`).textContent = el.value; applyShowIf(); });
  });
  applyShowIf();

  if (!t.noRun) $('#run').onclick = () => run();
  if (t.extra) t.extra.init?.($('#extra'));
  renderFiles();
}

async function addFiles(list) {
  const t = state.tool;
  const isPdf = (f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
  const isImg = (f) => f.type.startsWith('image/');
  const ok = list.filter((f) => (t.exts ? t.exts.test(f.name) : t.images ? isImg(f) : t.anyDoc ? isPdf(f) || isImg(f) : isPdf(f)));
  if (!ok.length) return showStatus(`Chỉ nhận ${t.extsLabel || (t.images ? 'file ảnh' : t.anyDoc ? 'file PDF hoặc ảnh' : 'file PDF')}.`, 'err');
  const loaded = [];
  for (const f of ok) {
    const r = await readFile(f);
    if (!t.images && (/\.pdf$/i.test(r.name) || r.type === 'application/pdf')) {
      try { r.pages = await core.pageCount(r.bytes); } catch { r.pages = null; r.locked = true; }
    }
    loaded.push(r);
  }
  state.files = t.multiple ? [...state.files, ...loaded] : [loaded[0]];
  showStatus('');
  renderFiles();
}

function renderFiles() {
  const t = state.tool;
  const ul = $('#files');
  ul.innerHTML = state.files.map((f, i) => `<li>
      <span class="name">${esc(f.name)}</span>
      <span class="meta">${f.locked ? '🔒 có mật khẩu · ' : f.pages ? f.pages + ' trang · ' : ''}${fmt(f.bytes.length)}</span>
      ${t.multiple ? `<button class="icon-btn" data-act="up" data-i="${i}" title="Lên">↑</button><button class="icon-btn" data-act="down" data-i="${i}" title="Xuống">↓</button>` : ''}
      <button class="icon-btn" data-act="rm" data-i="${i}" title="Bỏ">✕</button></li>`).join('');
  ul.querySelectorAll('button').forEach((b) => (b.onclick = () => {
    const i = +b.dataset.i, a = b.dataset.act;
    if (a === 'rm') state.files.splice(i, 1);
    else { const j = a === 'up' ? i - 1 : i + 1; if (j >= 0 && j < state.files.length) [state.files[i], state.files[j]] = [state.files[j], state.files[i]]; }
    renderFiles();
  }));
  t.extra?.onFiles?.($('#extra'), state.files);
}

function showStatus(msg, kind = '') {
  const el = $('#status');
  if (!el) return;
  el.className = 'status ' + kind;
  el.style.display = msg ? 'block' : 'none';
  el.textContent = msg;
}

function makeProgress() {
  const bar = $('#progress'), fill = $('#progress i');
  return {
    fn: (i, n, label) => { bar.style.display = 'block'; fill.style.width = `${Math.round((i / n) * 100)}%`; if (label) showStatus(label); },
    done: () => { bar.style.display = 'none'; fill.style.width = '0'; },
  };
}

async function run() {
  const t = state.tool;
  const need = t.min || 1;
  if (state.files.length < need) return showStatus(need > 1 ? `Cần chọn ít nhất ${need} file.` : 'Hãy chọn file trước.', 'err');
  if (state.files.some((f) => f.locked) && t.id !== 'unlock') return showStatus('Có file đang bị khóa bằng mật khẩu. Hãy dùng "Mở khóa PDF" trước.', 'err');
  const btn = $('#run');
  btn.disabled = true;
  const prog = makeProgress();
  try {
    showStatus('Đang xử lý…');
    let out = await t.run({ files: state.files, opts: readOpts(t), progress: prog.fn, ui: $('#extra') });
    if (Array.isArray(out)) out = { results: out };
    if (out.warn) return showStatus(out.warn, 'warn');
    if (!out.results.length) return showStatus('Không có kết quả để lưu.', 'warn');
    const saved = await saveResults(out.results, t.zipName);
    if (!saved) return showStatus('Đã huỷ lưu.');
    showStatus(['✓ Đã lưu: ' + saved, out.note, t.note].filter(Boolean).join('\n'));
  } catch (e) {
    console.error(e);
    showStatus('Lỗi: ' + errMsg(e), 'err');
  } finally {
    prog.done();
    btn.disabled = false;
  }
}

/* ------------------------------------------------------------------ ảnh → PDF */
async function toEmbeddable(f) {
  const b = f.bytes;
  if (b[0] === 0x89 && b[1] === 0x50) return { bytes: b, type: 'png' };
  if (b[0] === 0xff && b[1] === 0xd8) return { bytes: b, type: 'jpg' };
  const bmp = await createImageBitmap(new Blob([b]));
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
  return { bytes: new Uint8Array(await blob.arrayBuffer()), type: 'jpg' };
}

/* ------------------------------------------------------------------ Ký PDF */
function mountSign() {
  const S = { doc: null, page: 1, x: null, y: null, width: 0.22, drawn: false, bbox: null };
  const api = {
    init(extra) {
      extra.innerHTML = `
        <div class="card" id="sign-ui" style="margin-top:16px;display:none">
          <div class="field"><label>1. Vẽ chữ ký</label>
            <canvas class="sig-pad" id="sig-pad" width="840" height="300"></canvas>
            <div class="row"><button class="btn ghost" id="sig-clear" type="button">Xóa chữ ký</button></div></div>
          <div class="field"><label>2. Chọn trang và bấm lên trang để đặt chữ ký</label>
            <div class="row">
              <button class="btn ghost" id="pg-prev" type="button">◀</button>
              <span id="pg-label"></span>
              <button class="btn ghost" id="pg-next" type="button">▶</button>
              <label class="check" style="margin-left:12px">Cỡ chữ ký <input type="range" id="sig-w" min="8" max="60" value="22" style="width:140px"></label>
            </div></div>
          <div class="preview-box" id="pv"><canvas id="pv-canvas"></canvas><img class="sig" id="pv-sig" hidden></div>
        </div>`;
      const pad = $('#sig-pad'), ctx = pad.getContext('2d');
      ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111';
      let drawing = false;
      const pos = (e) => { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left) * (pad.width / r.width), (e.clientY - r.top) * (pad.height / r.height)]; };
      const grow = (x, y) => { const b = S.bbox || (S.bbox = [x, y, x, y]); b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); };
      pad.onpointerdown = (e) => { drawing = true; pad.setPointerCapture(e.pointerId); const [x, y] = pos(e); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 0.1, y + 0.1); ctx.stroke(); grow(x, y); S.drawn = true; };
      pad.onpointermove = (e) => { if (!drawing) return; const [x, y] = pos(e); ctx.lineTo(x, y); ctx.stroke(); grow(x, y); };
      pad.onpointerup = () => { drawing = false; updateOverlay(); };
      $('#sig-clear').onclick = () => { ctx.clearRect(0, 0, pad.width, pad.height); S.drawn = false; S.bbox = null; updateOverlay(); };
      $('#pg-prev').onclick = () => gotoPage(S.page - 1);
      $('#pg-next').onclick = () => gotoPage(S.page + 1);
      $('#sig-w').oninput = (e) => { S.width = e.target.value / 100; updateOverlay(); };
      $('#pv').onclick = (e) => {
        const r = $('#pv-canvas').getBoundingClientRect();
        S.x = Math.max(0, Math.min(1 - S.width, (e.clientX - r.left) / r.width - S.width / 2));
        S.y = Math.max(0, (e.clientY - r.top) / r.height - sigRatio() * S.width * (r.width / r.height) / 2);
        updateOverlay();
      };
    },
    async onFiles(extra, files) {
      const ui = $('#sign-ui');
      if (!files.length || files[0].locked) { ui.style.display = 'none'; S.doc = null; return; }
      try {
        S.doc = await openDoc(files[0].bytes);
      } catch (e) { return showStatus('Lỗi: ' + errMsg(e), 'err'); }
      ui.style.display = '';
      S.x = S.y = null;
      await gotoPage(1);
    },
  };

  function sigRatio() { const b = S.bbox; return b ? (b[3] - b[1] + 24) / (b[2] - b[0] + 24) : 0.4; }
  async function gotoPage(n) {
    if (!S.doc || n < 1 || n > S.doc.numPages) return;
    S.page = n;
    $('#pg-label').textContent = `Trang ${n} / ${S.doc.numPages}`;
    const first = await S.doc.getPage(n);
    const w = first.getViewport({ scale: 1 }).width;
    await renderToCanvas(S.doc, n, $('#pv-canvas'), Math.min(1.6, 640 / w));
    updateOverlay();
  }
  function sigPng() {
    const pad = $('#sig-pad'), b = S.bbox, m = 12;
    const x0 = Math.max(0, b[0] - m), y0 = Math.max(0, b[1] - m);
    const x1 = Math.min(pad.width, b[2] + m), y1 = Math.min(pad.height, b[3] + m);
    const c = document.createElement('canvas');
    c.width = x1 - x0; c.height = y1 - y0;
    c.getContext('2d').drawImage(pad, x0, y0, c.width, c.height, 0, 0, c.width, c.height);
    return c;
  }
  function updateOverlay() {
    const img = $('#pv-sig');
    if (!S.drawn || S.x == null) { img.hidden = true; return; }
    img.src = sigPng().toDataURL('image/png');
    img.style.left = S.x * 100 + '%'; img.style.top = S.y * 100 + '%'; img.style.width = S.width * 100 + '%';
    img.hidden = false;
  }
  // Gắn run tuỳ biến cho tool "sign"
  const tool = TOOLS.find((t) => t.id === 'sign');
  tool.run = async ({ files }) => {
    if (!S.drawn) throw new Error('Hãy vẽ chữ ký trước.');
    if (S.x == null) throw new Error('Hãy bấm lên trang để chọn vị trí đặt chữ ký.');
    const blob = await new Promise((r) => sigPng().toBlob(r, 'image/png'));
    const png = new Uint8Array(await blob.arrayBuffer());
    const out = await core.signPdf(files[0].bytes, { pngBytes: png, page: S.page - 1, x: S.x, y: S.y, width: S.width });
    return [{ name: `${base(files[0].name)}-da-ky.pdf`, bytes: out }];
  };
  return api;
}


/* ------------------------------------------------------------------ Sửa metadata */
function mountMeta() {
  return {
    async onFiles(extra, files) {
      if (!files.length || files[0].locked) return;
      try {
        const meta = await core.readMetadata(files[0].bytes);
        for (const k of Object.keys(meta)) { const el = $(`#opt-${k}`); if (el) el.value = meta[k]; }
      } catch (e) { showStatus('Lỗi: ' + errMsg(e), 'err'); }
    },
  };
}

/* ------------------------------------------------------------------ Đóng dấu ảnh */
function mountStamp() {
  const S = { img: null };
  const tool = TOOLS.find((t) => t.id === 'stamp');
  tool.run = async ({ files, opts }) => {
    if (!S.img) throw new Error('Hãy chọn ảnh con dấu / logo.');
    const e = await toEmbeddable(S.img);
    return [{ name: `${base(files[0].name)}-dong-dau.pdf`, bytes: await core.stampImage(files[0].bytes, { imgBytes: e.bytes, type: e.type, position: opts.position, widthPct: opts.widthPct, opacity: opts.opacity / 100, pages: opts.pages.trim() || null }) }];
  };
  return {
    init(extra) {
      extra.innerHTML = `<div class="card" style="margin-top:16px"><div class="field"><label for="stamp-img">Ảnh con dấu / logo</label>
        <input type="file" id="stamp-img" accept="image/*"><div class="hint">Dùng PNG nền trong suốt để đẹp nhất. Ảnh WebP/GIF sẽ chuyển sang JPG (mất nền trong suốt).</div></div></div>`;
      $('#stamp-img').onchange = async (e) => { S.img = e.target.files[0] ? await readFile(e.target.files[0]) : null; };
    },
  };
}

/* ------------------------------------------------------------------ Che thông tin (redact) */
function mountRedact() {
  const S = { doc: null, page: 1, rects: {}, draft: null };
  const tool = TOOLS.find((t) => t.id === 'redact');
  const fold = (s) => s.normalize('NFC').toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[̀-ͯ]/g, '');
  const total = () => Object.values(S.rects).reduce((n, a) => n + a.length, 0);

  function drawLayer() {
    const layer = $('#rd-layer');
    const list = [...(S.rects[S.page] || []), ...(S.draft ? [S.draft] : [])];
    layer.innerHTML = list.map((r) => `<div style="position:absolute;left:${r.x * 100}%;top:${r.y * 100}%;width:${r.w * 100}%;height:${r.h * 100}%;background:rgba(0,0,0,.82);outline:1px solid #e53935"></div>`).join('');
    const pages = Object.keys(S.rects).filter((k) => S.rects[k].length).length;
    $('#rd-count').textContent = total() ? `Đã chọn ${total()} vùng che ở ${pages} trang.` : 'Chưa có vùng che nào.';
  }
  async function gotoPage(n) {
    if (!S.doc || n < 1 || n > S.doc.numPages) return;
    S.page = n;
    $('#rd-label').textContent = `Trang ${n} / ${S.doc.numPages}`;
    const w = (await S.doc.getPage(n)).getViewport({ scale: 1 }).width;
    await renderToCanvas(S.doc, n, $('#rd-canvas'), Math.min(1.6, 640 / w));
    drawLayer();
  }
  const mctx = document.createElement('canvas').getContext('2d');
  mctx.fontKerning = 'none'; // PDF đặt chữ theo độ rộng từng ký tự, không co cặp chữ như trình duyệt
  // Tỉ lệ độ rộng của s so với cả mẩu chữ, đo bằng đúng font của PDF (font tỉ lệ nên không thể ước lượng theo số ký tự)
  const frac = (it, upto) => {
    mctx.font = `100px ${it.family}`;
    const full = mctx.measureText(it.str).width;
    return full > 0 ? mctx.measureText(it.str.slice(0, upto)).width / full : upto / Math.max(1, it.str.length);
  };
  async function findText() {
    const q = fold($('#rd-q').value.trim());
    if (!q) return;
    let hits = 0, skewed = 0;
    $('#rd-found').textContent = 'Đang tìm…';
    for (let n = 1; n <= S.doc.numPages; n++) {
      const probe = await renderPageCanvas(S.doc, n, 0.2); // vẽ thử để pdf.js nạp font của trang rồi mới đo được
      probe.canvas.width = probe.canvas.height = 0;
      const { items, width: W, height: H, skewed: sk } = await extractTextBoxes(S.doc, n);
      skewed += sk;
      // toạ độ theo hướng chữ: a = dọc theo dòng, p = vuông góc (hướng "lên" của chữ là (uy, -ux))
      const A = (it) => it.x * it.ux + it.y * it.uy, P = (it) => it.x * it.uy - it.y * it.ux;
      const rows = [];
      for (const it of [...items].sort((s, t) => (s.ux - t.ux) || (s.uy - t.uy) || (P(s) - P(t)) || (A(s) - A(t)))) {
        const row = rows[rows.length - 1];
        if (row && row.ux === it.ux && row.uy === it.uy && Math.abs(row.p - P(it)) <= 0.45 * it.size) row.items.push(it);
        else rows.push({ ux: it.ux, uy: it.uy, p: P(it), items: [it] });
      }
      for (const row of rows) {
        row.items.sort((s, t) => A(s) - A(t));
        let text = '', segs = [], prevEnd = null;
        for (const it of row.items) {
          if (prevEnd !== null && A(it) - prevEnd > 0.15 * it.size && !text.endsWith(' ')) text += ' ';
          segs.push({ s: text.length, e: text.length + it.str.length, it });
          text += it.str; prevEnd = A(it) + it.w;
        }
        const f = fold(text);
        if (f.length !== text.length) continue; // an toàn: bỏ dòng nếu độ dài lệch sau khi bỏ dấu
        // điểm (toạ độ khung nhìn) trên đường cơ sở tại ký tự thứ c
        const posAt = (c) => {
          const sg = segs.find((g) => c >= g.s && c <= g.e) || segs[segs.length - 1], it = sg.it;
          const d = it.w * frac(it, Math.min(it.str.length, Math.max(0, c - sg.s)));
          return [it.x + it.ux * d, it.y + it.uy * d];
        };
        for (let at = f.indexOf(q); at !== -1; at = f.indexOf(q, at + q.length)) {
          const it0 = (segs.find((g) => at >= g.s && at < g.e) || segs[0]).it;
          const { ux, uy, size } = it0, vx = uy, vy = -ux, pad = 0.14 * size; // ưu tiên che dư hơn che sót
          // chiều cao thật của đoạn chữ khớp (kể cả dấu chồng như ễ, ấ) đo bằng chính font của PDF
          mctx.font = `100px ${it0.family}`;
          const mt = mctx.measureText(text.slice(at, at + q.length));
          const asc = (Math.max(0.9, (mt.actualBoundingBoxAscent || 0) / 100) + 0.1) * size; // +0.1em biên an toàn cho dấu chồng
          const dsc = (Math.max(0.22, (mt.actualBoundingBoxDescent || 0) / 100) + 0.1) * size; // +0.1em cho đuôi chữ g, y, p…
          const p0 = posAt(at), p1 = posAt(at + q.length);
          const c1 = [p0[0] - ux * pad - vx * dsc, p0[1] - uy * pad - vy * dsc];
          const c2 = [p1[0] + ux * pad + vx * asc, p1[1] + uy * pad + vy * asc];
          const x0 = Math.min(c1[0], c2[0]), x1 = Math.max(c1[0], c2[0]), y0 = Math.min(c1[1], c2[1]), y1 = Math.max(c1[1], c2[1]);
          (S.rects[n] ||= []).push({ x: Math.max(0, x0 / W), y: Math.max(0, y0 / H), w: (x1 - x0) / W, h: (y1 - y0) / H });
          hits++;
        }
      }
    }
    const warn = skewed ? `\n⚠ Có ${skewed} mẩu chữ nghiêng chéo mà công cụ không tự tìm được — hãy xem từng trang và kéo chuột vẽ tay nếu cần.` : '';
    $('#rd-found').textContent = (hits ? `Đã thêm ${hits} vùng che. Xem lại từng trang để chắc chắn đúng vị trí.` : 'Không tìm thấy. Chữ nằm trong ảnh scan thì hãy kéo chuột vẽ tay.') + warn;
    drawLayer();
  }

  tool.run = async ({ files, progress }) => {
    if (!total()) throw new Error('Chưa có vùng che nào. Hãy tìm chữ hoặc kéo chuột vẽ vùng cần che.');
    const map = {}, pages = Object.keys(S.rects).filter((k) => S.rects[k].length).map(Number);
    let done = 0;
    for (const n of pages) {
      progress(done++, pages.length, `Đang che trang ${n}`);
      const { canvas, widthPt, heightPt } = await renderPageCanvas(S.doc, n, 200 / 72);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#000';
      for (const r of S.rects[n]) ctx.fillRect(Math.floor(r.x * canvas.width), Math.floor(r.y * canvas.height), Math.ceil(r.w * canvas.width), Math.ceil(r.h * canvas.height));
      const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
      map[n - 1] = { jpeg: new Uint8Array(await blob.arrayBuffer()), widthPt, heightPt };
      canvas.width = canvas.height = 0;
    }
    const bytes = await core.replacePagesWithImages(files[0].bytes, map);
    return { results: [{ name: `${base(files[0].name)}-da-che.pdf`, bytes }], note: `Đã che ${total()} vùng ở ${pages.length} trang. Các trang này giờ là ảnh (không chọn/copy chữ được); các trang còn lại giữ nguyên. Bookmark và form của file gốc không được giữ.` };
  };

  return {
    init(extra) {
      extra.innerHTML = `
        <div class="card" id="rd-ui" style="margin-top:16px;display:none">
          <div class="field"><label for="rd-q">1. Tìm và che tự động (không phân biệt hoa/thường và dấu)</label>
            <div class="row"><input type="text" id="rd-q" placeholder="Ví dụ: 0901234567 hoặc Nguyễn Văn A" style="flex:1;min-width:220px"><button class="btn ghost" id="rd-find" type="button">Tìm và che ở mọi trang</button></div>
            <div class="hint" id="rd-found"></div></div>
          <div class="field"><label>2. Hoặc kéo chuột trên trang để vẽ vùng che</label>
            <div class="row"><button class="btn ghost" id="rd-prev" type="button">◀</button><span id="rd-label"></span><button class="btn ghost" id="rd-next" type="button">▶</button>
              <button class="btn ghost" id="rd-undo" type="button">Hoàn tác vùng cuối</button><button class="btn ghost" id="rd-clear" type="button">Xóa vùng ở trang này</button></div></div>
          <div class="preview-box" id="rd-pv" style="touch-action:none"><canvas id="rd-canvas"></canvas><div id="rd-layer" style="position:absolute;inset:0;pointer-events:none"></div></div>
          <div class="hint" id="rd-count" style="margin-top:8px"></div>
        </div>`;
      $('#rd-find').onclick = findText;
      $('#rd-q').onkeydown = (e) => { if (e.key === 'Enter') findText(); };
      $('#rd-prev').onclick = () => gotoPage(S.page - 1);
      $('#rd-next').onclick = () => gotoPage(S.page + 1);
      $('#rd-undo').onclick = () => { (S.rects[S.page] || []).pop(); drawLayer(); };
      $('#rd-clear').onclick = () => { S.rects[S.page] = []; drawLayer(); };
      const pv = $('#rd-pv');
      const pt = (e) => { const b = $('#rd-canvas').getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), Math.min(1, Math.max(0, (e.clientY - b.top) / b.height))]; };
      let start = null;
      pv.onpointerdown = (e) => { start = pt(e); pv.setPointerCapture(e.pointerId); };
      pv.onpointermove = (e) => { if (!start) return; const [x, y] = pt(e); S.draft = { x: Math.min(start[0], x), y: Math.min(start[1], y), w: Math.abs(x - start[0]), h: Math.abs(y - start[1]) }; drawLayer(); };
      pv.onpointerup = () => { if (S.draft && S.draft.w > 0.004 && S.draft.h > 0.004) (S.rects[S.page] ||= []).push(S.draft); S.draft = null; start = null; drawLayer(); };
    },
    async onFiles(extra, files) {
      const ui = $('#rd-ui');
      S.rects = {}; S.draft = null;
      if (!files.length || files[0].locked) { ui.style.display = 'none'; S.doc = null; return; }
      try { S.doc = await openDoc(files[0].bytes); } catch (e) { return showStatus('Lỗi: ' + errMsg(e), 'err'); }
      ui.style.display = '';
      $('#rd-found').textContent = '';
      await gotoPage(1);
    },
  };
}

/* ------------------------------------------------------------------ Flipbook */
function mountFlipbook() {
  let pf = null, pages = [], docName = 'flipbook';
  const api = {
    init(extra) {
      extra.innerHTML = `
        <div class="row" style="margin-top:16px"><button class="btn" id="fb-make" type="button">Tạo flipbook</button></div>
        <div id="fb-out" style="margin-top:16px"></div>`;
      $('#fb-make').onclick = make;
      state.cleanup = () => { pf?.destroy(); pf = null; pages = []; };
    },
  };

  async function make() {
    if (!state.files.length) return showStatus('Hãy chọn file PDF trước.', 'err');
    if (state.files[0].locked) return showStatus('File có mật khẩu. Hãy dùng "Mở khóa PDF" trước.', 'err');
    const btn = $('#fb-make'); btn.disabled = true;
    const prog = makeProgress();
    try {
      const opts = readOpts(state.tool);
      docName = base(state.files[0].name);
      const doc = await openDoc(state.files[0].bytes);
      pages = [];
      for (let i = 1; i <= doc.numPages; i++) {
        prog.fn(i - 1, doc.numPages, `Đang dựng trang ${i}/${doc.numPages}`);
        pages.push(await renderToDataUrl(doc, i, { scale: +opts.dpi, quality: 0.78 }));
      }
      showStatus('');
      show(opts);
    } catch (e) { console.error(e); showStatus('Lỗi: ' + errMsg(e), 'err'); }
    finally { prog.done(); btn.disabled = false; }
  }

  function show(opts) {
    pf?.destroy();
    const w = pages[0].w, h = pages[0].h;
    $('#fb-out').innerHTML = `
      <div class="flip-stage"><div id="book"></div></div>
      <div class="row" style="margin-top:12px">
        <button class="btn ghost" id="fb-prev" type="button">◀ Trang trước</button>
        <span id="fb-idx" class="hint"></span>
        <button class="btn ghost" id="fb-next" type="button">Trang sau ▶</button>
        <span style="flex:1"></span>
        <button class="btn" id="fb-export" type="button">Xuất file HTML</button>
      </div>`;
    pf = new PageFlip($('#book'), { width: 360, height: Math.round((360 * h) / w), size: 'stretch', minWidth: 240, maxWidth: 520, minHeight: 320, maxHeight: 760, showCover: opts.cover, maxShadowOpacity: 0.5, mobileScrollSupport: false });
    pf.loadFromImages(pages.map((p) => p.url));
    const upd = () => { $('#fb-idx').textContent = `Trang ${pf.getCurrentPageIndex() + 1} / ${pf.getPageCount()}`; };
    pf.on('flip', upd); upd();
    $('#fb-prev').onclick = () => pf.flipPrev();
    $('#fb-next').onclick = () => pf.flipNext();
    $('#fb-export').onclick = async () => {
      try {
        const html = buildFlipHtml(docName, pages, opts.cover);
        const saved = await saveOne(new TextEncoder().encode(html), `${docName}-flipbook.html`, 'text/html');
        if (saved) showStatus(`✓ Đã lưu: ${saved}\nFile HTML này mở được bằng mọi trình duyệt, không cần mạng.`);
      } catch (e) { showStatus('Lỗi: ' + errMsg(e), 'err'); }
    };
  }
  return api;
}

function buildFlipHtml(title, pages, cover) {
  const w = pages[0].w, h = pages[0].h;
  const lib = pageFlipRaw.replace(/<\/script/gi, '<\\/script');
  const data = JSON.stringify(pages.map((p) => p.url));
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>html,body{margin:0;height:100%;background:#20262a;color:#fff;font-family:system-ui,sans-serif}
body{display:flex;flex-direction:column;align-items:center;justify-content:center}
#book{margin:12px auto 70px}.bar{position:fixed;bottom:10px;left:50%;transform:translateX(-50%);z-index:10;display:flex;gap:12px;align-items:center;padding:8px 14px;background:#000a;border-radius:12px}
button{font:inherit;padding:8px 16px;border-radius:8px;border:1px solid #3bb88c;background:transparent;color:#3bb88c;cursor:pointer}</style></head>
<body><div id="book"></div><div class="bar"><button id="p">◀</button><span id="i"></span><button id="n">▶</button></div>
<script>${lib}<\/script>
<script>
const pages=${data};
const pf=new St.PageFlip(document.getElementById('book'),{width:360,height:${Math.round((360 * h) / w)},size:'stretch',minWidth:200,maxWidth:700,minHeight:200,maxHeight:Math.max(260,innerHeight-90),showCover:${cover ? 'true' : 'false'},maxShadowOpacity:.5,mobileScrollSupport:false});
pf.loadFromImages(pages);
const u=()=>document.getElementById('i').textContent=(pf.getCurrentPageIndex()+1)+' / '+pf.getPageCount();
pf.on('flip',u);u();
document.getElementById('p').onclick=()=>pf.flipPrev();
document.getElementById('n').onclick=()=>pf.flipNext();
addEventListener('keydown',e=>{if(e.key==='ArrowLeft')pf.flipPrev();if(e.key==='ArrowRight')pf.flipNext();});
<\/script></body></html>`;
}

/* ------------------------------------------------------------------ khởi động */
// Các tool có `extra` là một hàm khởi tạo trả về {init,onFiles}; tạo instance khi chọn tool.
TOOLS.forEach((t) => {
  if (typeof t.extra === 'function') {
    const factory = t.extra;
    Object.defineProperty(t, 'extra', { get() { return (this._inst ||= factory()); }, configurable: true });
  }
});
selectTool('merge');
