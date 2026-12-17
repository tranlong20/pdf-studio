// Render trang PDF bằng pdf.js (chạy hoàn toàn offline trong WebView).
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export async function openDoc(bytes, password) {
  // pdf.js lấy quyền sở hữu buffer nên luôn đưa bản sao
  return pdfjs.getDocument({ data: bytes.slice(), password }).promise;
}

async function toCanvas(doc, n, scale) {
  const page = await doc.getPage(n);
  const vp = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
  page.cleanup();
  return { canvas, widthPt: page.getViewport({ scale: 1 }).width, heightPt: page.getViewport({ scale: 1 }).height };
}

const blobOf = (canvas, type, q) => new Promise((res) => canvas.toBlob(res, type, q));

/** Render một trang ra bytes (png/jpeg). */
export async function renderToBytes(doc, n, { scale = 2, type = 'image/jpeg', quality = 0.8 } = {}) {
  const { canvas, widthPt, heightPt } = await toCanvas(doc, n, scale);
  const blob = await blobOf(canvas, type, quality);
  canvas.width = canvas.height = 0; // giải phóng bộ nhớ
  return { bytes: new Uint8Array(await blob.arrayBuffer()), widthPt, heightPt };
}

export async function renderToDataUrl(doc, n, { scale = 1.2, quality = 0.75 } = {}) {
  const { canvas, widthPt, heightPt } = await toCanvas(doc, n, scale);
  const url = canvas.toDataURL('image/jpeg', quality);
  const w = canvas.width, h = canvas.height;
  canvas.width = canvas.height = 0;
  return { url, w, h, widthPt, heightPt };
}

/** Render lên canvas có sẵn (dùng cho xem trước khi ký). */
export async function renderToCanvas(doc, n, canvas, scale = 1) {
  const page = await doc.getPage(n);
  const vp = page.getViewport({ scale });
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
}

/** Render trang ra canvas để OCR / xử lý tiếp (người gọi tự giải phóng canvas). */
export async function renderPageCanvas(doc, n, scale) {
  return toCanvas(doc, n, scale);
}

/** Lấy các mẩu chữ kèm toạ độ (đơn vị pt, gốc dưới-trái) để dựng lại văn bản. */
export async function extractTextItems(doc, n) {
  const page = await doc.getPage(n);
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  const items = [];
  for (const i of tc.items) {
    if (!('str' in i) || !i.str.trim()) continue;
    items.push({ str: i.str, x: i.transform[4], y: i.transform[5], w: i.width, size: Math.hypot(i.transform[0], i.transform[1]) || i.height || 10 });
  }
  page.cleanup();
  return { items, width: vp.width, height: vp.height };
}

/** Các mẩu chữ theo toạ độ khung nhìn (pt, gốc trên-trái, đã tính xoay trang), kèm hướng chạy chữ (ux,uy) ∈ {-1,0,1}.
 *  Chữ nghiêng chéo (không theo 4 hướng chính) không có hộp chính xác nên được đếm vào `skewed` để báo cho người dùng. */
export async function extractTextBoxes(doc, n) {
  const page = await doc.getPage(n);
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  const items = [];
  let skewed = 0;
  const snap = (v) => (Math.abs(v) > 0.92 ? Math.sign(v) : Math.abs(v) < 0.08 ? 0 : null);
  for (const i of tc.items) {
    if (!('str' in i) || !i.str.trim()) continue;
    const t = pdfjs.Util.transform(vp.transform, i.transform);
    const len = Math.hypot(t[0], t[1]) || 1;
    const ux = snap(t[0] / len), uy = snap(t[1] / len);
    if (ux === null || uy === null) { skewed++; continue; }
    items.push({ str: i.str.normalize('NFC'), x: t[4], y: t[5], w: i.width, size: Math.hypot(t[2], t[3]) || 10, ux, uy, family: (tc.styles[i.fontName] || {}).fontFamily || 'sans-serif' });
  }
  page.cleanup();
  return { items, width: vp.width, height: vp.height, skewed };
}
