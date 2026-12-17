// Chép font + dữ liệu OCR từ node_modules vào public/ để app chạy hoàn toàn offline.
import fs from 'node:fs';
import path from 'node:path';

const langs = JSON.parse(fs.readFileSync('scripts/ocr-langs.json', 'utf8'));

const nm = (p) => path.resolve('node_modules', p);
const jobs = [
  ['@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf', 'public/fonts/NotoSans-Regular.ttf'],
  ['@expo-google-fonts/noto-sans/700Bold/NotoSans_700Bold.ttf', 'public/fonts/NotoSans-Bold.ttf'],
  ['tesseract.js/dist/worker.min.js', 'public/ocr/worker.min.js'],
  ['tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'public/ocr/core/tesseract-core-simd-lstm.wasm.js'],
  ['tesseract.js-core/tesseract-core-lstm.wasm.js', 'public/ocr/core/tesseract-core-lstm.wasm.js'],
  ...langs.map(({ code }) => [`@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`, `public/ocr/lang/${code}.traineddata.gz`]),
];
for (const [src, dst] of jobs) {
  if (!fs.existsSync(nm(src))) { console.error('Thiếu file:', src, '— hãy chạy npm install'); process.exit(1); }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  if (!fs.existsSync(dst) || fs.statSync(dst).size !== fs.statSync(nm(src)).size) fs.copyFileSync(nm(src), dst);
}
console.log('Đã chuẩn bị font + dữ liệu OCR trong public/');
