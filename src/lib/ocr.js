// OCR offline bằng tesseract.js: worker, wasm và dữ liệu ngôn ngữ đều nằm trong public/ocr (chép bởi scripts/copy-assets.mjs).
import { createWorker } from 'tesseract.js';
import langList from '../../scripts/ocr-langs.json';
import { fixCjkSpaces } from './pdf2doc.js';

const abs = (p) => new URL(p, new URL(import.meta.env.BASE_URL, document.baseURI)).href;

function simdOk() {
  try {
    return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
  } catch { return false; }
}

// Danh sách ngôn ngữ dùng chung với scripts/copy-assets.mjs (thêm/bớt ngôn ngữ chỉ cần sửa scripts/ocr-langs.json rồi npm install gói @tesseract.js-data/<mã>)
export const OCR_LANGS = langList.map(({ code, label }) => [code, label]);

export async function createOcr(lang, logger) {
  const langs = (Array.isArray(lang) ? lang : String(lang || '').split('+')).filter(Boolean);
  if (!langs.length) throw new Error('Hãy tick ít nhất một ngôn ngữ.');
  return createWorker(langs, 1, {
    workerPath: abs('ocr/worker.min.js'),
    corePath: abs('ocr/core/' + (simdOk() ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js')),
    langPath: abs('ocr/lang').replace(/\/$/, ''),
    workerBlobURL: false, // nạp worker thẳng từ cùng nguồn (an toàn với Tauri)
    gzip: true,
    cacheMethod: 'none',
    logger,
  });
}

/** Nhận dạng một canvas. Trả về {text, lines:[{text,x0,y0,x1,y1}]} (toạ độ pixel). */
export async function ocrCanvas(worker, canvas) {
  const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
  const lines = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
    const text = fixCjkSpaces((l.text || '').replace(/\s+$/, ''));
    if (text.trim()) lines.push({ text, x0: l.bbox.x0, y0: l.bbox.y0, x1: l.bbox.x1, y1: l.bbox.y1 });
  }
  return { text: fixCjkSpaces(data.text || ''), lines };
}
