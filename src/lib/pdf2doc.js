// Dựng lại văn bản từ các mẩu chữ của PDF rồi xuất .docx. Thuần JS, chạy được cả Node (để test).
import { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType } from 'docx';

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const BULLET = /^(\d{1,3}[.)]|[a-z][.)]|[-•*–·●○▪■])\s+/i;
// Ký tự điều khiển không hợp lệ trong XML (làm hỏng .docx); pdf.js đôi khi trả ra khi trích chữ từ font con
export const stripCtl = (s) => String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
/** Tesseract chèn dấu cách giữa từng chữ Hán/kana ("欢迎 来 到") làm hỏng tìm kiếm; bỏ dấu cách nằm giữa hai ký tự CJK. Chữ Hangul giữ nguyên vì tiếng Hàn có dấu cách giữa các từ. */
export const fixCjkSpaces = (s) => String(s).replace(/(?<=[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef])[ \t]+(?=[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef])/g, '');
const SENTENCE_END = /[.!?:;…”"]$/;

/** items: [{str,x,y,w,size}] (y tính từ đáy trang). Trả về mảng block {kind:'h'|'p', level, text, size, align}. */
export function layoutPage(items, pageW) {
  if (!items.length) return [];
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows = [];
  for (const it of sorted) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row.y - it.y) <= Math.max(2, 0.45 * Math.min(row.size, it.size))) {
      row.items.push(it); row.size = Math.max(row.size, it.size);
    } else rows.push({ y: it.y, size: it.size, items: [it] });
  }

  const lines = rows.map((row) => {
    const its = row.items.sort((a, b) => a.x - b.x);
    let text = '', prevEnd = null;
    const weight = new Map();
    for (const it of its) {
      if (prevEnd !== null) {
        const gap = it.x - prevEnd;
        if (gap > 2.5 * row.size) text += '    ';
        else if (gap > 0.18 * row.size && !text.endsWith(' ') && !it.str.startsWith(' ')) text += ' ';
      }
      text += stripCtl(it.str);
      prevEnd = it.x + it.w;
      const k = Math.round(it.size * 2) / 2;
      weight.set(k, (weight.get(k) || 0) + it.str.length);
    }
    const size = [...weight.entries()].sort((a, b) => b[1] - a[1])[0][0];
    return { text: text.replace(/\s+$/, '').replace(/^\s+/, ''), x0: its[0].x, x1: prevEnd, y: row.y, size };
  }).filter((l) => l.text);
  if (!lines.length) return [];

  // cỡ chữ thân bài = cỡ phổ biến nhất theo số ký tự
  const cnt = new Map();
  for (const l of lines) cnt.set(l.size, (cnt.get(l.size) || 0) + l.text.length);
  const body = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const gaps = [];
  for (let i = 1; i < lines.length; i++) if (Math.abs(lines[i].size - body) < 1 && Math.abs(lines[i - 1].size - body) < 1) gaps.push(lines[i - 1].y - lines[i].y);
  const pitch = median(gaps) || body * 1.2;
  const rightEdge = [...lines.map((l) => l.x1)].sort((a, b) => a - b)[Math.floor(lines.length * 0.9)] ?? pageW;

  const paras = [];
  let cur = null, prev = null;
  for (const L of lines) {
    const heading = L.size >= body * 1.25;
    let fresh = !cur;
    if (cur) {
      const gap = prev.y - L.y;
      if (cur.heading !== heading || (heading && Math.abs(L.size - cur.size) > 1)) fresh = true;
      else if (gap > pitch * 1.4) fresh = true;
      else if (!heading && BULLET.test(L.text)) fresh = true;
      else if (!heading && L.x0 - prev.x0 > body && SENTENCE_END.test(prev.text)) fresh = true;
      else if (!heading && prev.x1 < rightEdge - 0.12 * pageW && SENTENCE_END.test(prev.text)) fresh = true;
    }
    if (fresh) { cur = { heading, size: L.size, lines: [L] }; paras.push(cur); } else cur.lines.push(L);
    prev = L;
  }

  const hs = [...new Set(paras.filter((p) => p.heading).map((p) => p.size))].sort((a, b) => b - a);
  return paras.map((p) => {
    let text = '';
    for (const l of p.lines) {
      if (!text) text = l.text;
      else if (/[A-Za-zÀ-ỹ]-$/.test(text) && /^[a-zà-ỹ]/.test(l.text)) text = text.slice(0, -1) + l.text;
      else text += ' ' + l.text;
    }
    const centers = p.lines.every((l) => Math.abs((l.x0 + l.x1) / 2 - pageW / 2) < 0.04 * pageW && l.x0 > 0.12 * pageW);
    return { kind: p.heading ? 'h' : 'p', level: p.heading ? Math.min(3, hs.indexOf(p.size) + 1) : 0, text, size: p.size, align: centers ? 'center' : 'left' };
  });
}

/** Văn bản OCR thô -> block đoạn. */
export function blocksFromText(text) {
  return String(text).split(/\n\s*\n/).map((p) => p.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean)
    .map((t) => ({ kind: 'p', level: 0, text: t, size: 11, align: 'left' }));
}

/** pages: [{blocks, width, height}] (pt) -> Uint8Array .docx */
export async function buildDocx(pages, { font = 'Arial' } = {}) {
  const levels = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3];
  const children = [];
  pages.forEach((pg, pi) => {
    if (!pg.blocks.length) {
      if (pi > 0) children.push(new Paragraph({ pageBreakBefore: true, children: [] }));
      return;
    }
    pg.blocks.forEach((b, bi) => {
      const half = Math.max(16, Math.min(80, Math.round(b.size * 2)));
      children.push(new Paragraph({
        pageBreakBefore: pi > 0 && bi === 0,
        heading: b.kind === 'h' ? levels[b.level - 1] : undefined,
        alignment: b.align === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT,
        spacing: { after: 120 },
        children: [new TextRun({ text: stripCtl(b.text), size: half, bold: b.kind === 'h', font })],
      }));
    });
  });
  const first = pages[0] || { width: 595, height: 842 };
  const doc = new Document({
    sections: [{
      properties: { page: { size: { width: Math.round(first.width * 20), height: Math.round(first.height * 20) }, margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } },
      children: children.length ? children : [new Paragraph('')],
    }],
  });
  try {
    return new Uint8Array(await (await Packer.toBlob(doc)).arrayBuffer());
  } catch {
    return new Uint8Array(await Packer.toBuffer(doc));
  }
}
