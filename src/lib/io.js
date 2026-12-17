// Mở / lưu file: dùng hộp thoại hệ thống khi chạy trong Tauri, tải xuống thường khi chạy trên trình duyệt.
import { zipSync } from 'fflate';

const inTauri = () => typeof window !== 'undefined' && !!window.__TAURI_INTERNALS__;

export async function saveOne(bytes, suggestedName, mime = 'application/pdf') {
  if (inTauri()) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const { writeFile } = await import('@tauri-apps/plugin-fs');
    const ext = suggestedName.split('.').pop();
    const path = await save({ defaultPath: suggestedName, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (!path) return null; // người dùng huỷ
    await writeFile(path, bytes);
    return path;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type: mime }));
  a.download = suggestedName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  return suggestedName;
}

/** results: [{name, bytes, mime?}] — 1 file thì lưu thẳng, nhiều file thì nén zip. */
export async function saveResults(results, zipName = 'ket-qua.zip') {
  if (results.length === 1) return saveOne(results[0].bytes, results[0].name, results[0].mime);
  const entries = {};
  for (const r of results) entries[r.name] = [r.bytes, { level: 0 }];
  return saveOne(zipSync(entries), zipName, 'application/zip');
}

export async function readFile(file) {
  return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), type: file.type };
}

/** Đọc file tĩnh đi kèm app (font, dữ liệu OCR…) — hoạt động offline cả trong Tauri. */
export async function loadAsset(relPath) {
  const url = new URL(relPath, new URL(import.meta.env.BASE_URL, document.baseURI)).href;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Không đọc được ${relPath} (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}
