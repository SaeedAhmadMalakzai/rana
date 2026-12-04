/**
 * A very small text-only PDF writer (A4, Helvetica). Enough for receipts;
 * no dependency. Text is reduced to Latin-1: characters outside it are
 * replaced (receipts carry ids, numbers and plain names only).
 */
const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN = 56;
const LINE_H = 16;
const WRAP = 88;

const REPLACEMENTS: Record<string, string> = { '–': '-', '—': '-', '·': '-', '’': "'", '‘': "'", '“': '"', '”': '"', '…': '...', '•': '-' };

function latin1(s: string): string {
  let out = '';
  for (const ch of s) {
    const r = REPLACEMENTS[ch];
    if (r !== undefined) out += r;
    else out += ch.charCodeAt(0) <= 0xff && ch.length === 1 ? ch : '?';
  }
  return out;
}

const escapePdf = (s: string): string => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)').replace(/[\r\n]/g, ' ');

function wrap(line: string): string[] {
  if (line.length <= WRAP) return [line];
  const out: string[] = [];
  let rest = line;
  while (rest.length > WRAP) {
    const cut = rest.lastIndexOf(' ', WRAP);
    const at = cut > 20 ? cut : WRAP;
    out.push(rest.slice(0, at));
    rest = rest.slice(at).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}

export interface PdfLine {
  text: string;
  bold?: boolean;
  size?: number;
}

export function textPdf(lines: PdfLine[]): Buffer {
  const expanded: PdfLine[] = [];
  for (const l of lines) for (const w of wrap(latin1(l.text))) expanded.push({ ...l, text: w });
  const perPage = Math.floor((PAGE_H - 2 * MARGIN) / LINE_H);
  const pages: PdfLine[][] = [];
  for (let i = 0; i < Math.max(1, expanded.length); i += perPage) pages.push(expanded.slice(i, i + perPage));

  const objects: string[] = [];
  const add = (body: string): number => {
    objects.push(body);
    return objects.length;
  };
  const catalogId = add('');
  const pagesId = add('');
  const fontId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const boldId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const pageIds: number[] = [];
  for (const page of pages) {
    let y = PAGE_H - MARGIN;
    const ops: string[] = [];
    for (const l of page) {
      ops.push(`BT /${l.bold ? 'F2' : 'F1'} ${l.size ?? 11} Tf ${MARGIN} ${y} Td (${escapePdf(l.text)}) Tj ET`);
      y -= LINE_H;
    }
    const stream = ops.join('\n');
    const contentId = add(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
    pageIds.push(
      add(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 ${fontId} 0 R /F2 ${boldId} 0 R >> >> /Contents ${contentId} 0 R >>`,
      ),
    );
  }
  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) pdf += `${String(o).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
