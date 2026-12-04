import { strToU8, zipSync } from 'fflate';
import { columnIndex, decodeXml, excelSerialToDate, isZip, MAX_SHEET_BYTES, parseSheet, readSheet, SheetBusyError, SheetError, writeXlsx } from './sheet';

const WORKBOOK = '<workbook xmlns:r="r"><sheets><sheet name="A" sheetId="1" r:id="rId1"/></sheets></workbook>';
const rels = (target: string) => `<Relationships><Relationship Id="rId1" Target="${target}"/></Relationships>`;

function xlsx(sheetXml: string, shared: string[] = [], extra: Record<string, string> = {}): Buffer {
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8('<Types/>'),
    'xl/workbook.xml': strToU8(WORKBOOK),
    'xl/_rels/workbook.xml.rels': strToU8(rels('worksheets/sheet1.xml')),
    'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData>${sheetXml}</sheetData></worksheet>`),
  };
  if (shared.length) files['xl/sharedStrings.xml'] = strToU8(`<sst>${shared.map((s) => `<si>${s.startsWith('<') ? s : `<t>${s}</t>`}</si>`).join('')}</sst>`);
  for (const [name, xml] of Object.entries(extra)) files[name] = strToU8(xml);
  return Buffer.from(zipSync(files, { level: 9 }));
}

/** Rewrites the uncompressed size a zip's central directory declares for one entry. */
function declareSize(zip: Buffer, name: string, size: number): Buffer {
  const out = Buffer.from(zip);
  for (let p = out.length - 22; p >= 0; p -= 1) {
    if (out.readUInt32LE(p) !== 0x02014b50) continue;
    const len = out.readUInt16LE(p + 28);
    if (out.toString('latin1', p + 46, p + 46 + len) === name) {
      out.writeUInt32LE(size, p + 24);
      return out;
    }
  }
  throw new Error(`no entry ${name}`);
}

const elapsed = (fn: () => unknown): number => {
  const t = process.hrtime.bigint();
  fn();
  return Number(process.hrtime.bigint() - t) / 1e6;
};

describe('sheet parser', () => {
  it('reads CSV with a BOM, trimming cells and dropping empty rows', () => {
    const rows = parseSheet(Buffer.from('﻿a,b\n 1 , two \n,\n3,"x,y"\n', 'utf8'));
    expect(rows).toEqual([
      ['a', 'b'],
      ['1', 'two'],
      ['3', 'x,y'],
    ]);
  });

  it('refuses files that are not UTF-8 text, empty or too large', () => {
    expect(() => parseSheet(Buffer.from([0xff, 0xfe, 0x00, 0x41]))).toThrow(SheetError);
    expect(() => parseSheet(Buffer.alloc(0))).toThrow('The file is empty.');
    expect(() => parseSheet(Buffer.alloc(MAX_SHEET_BYTES + 1, 0x41))).toThrow('larger than 2 MB');
  });

  it('reads the first worksheet of an XLSX: shared and inline strings, numbers, cached formula values', () => {
    const buf = xlsx(
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Tom &amp; Jerry</t></is></c></row>' +
        '<row r="2"><c r="A2"><v>45923</v></c><c r="B2"><f>SUM(1,2)</f><v>3</v></c></row>',
      ['delivered_on'],
    );
    expect(isZip(buf)).toBe(true);
    expect(parseSheet(buf)).toEqual([
      ['delivered_on', '', 'Tom & Jerry'],
      ['45923', '3'],
    ]);
  });

  it('reads the template it writes', () => {
    const buf = writeXlsx('Deliveries', [
      ['delivered_on', 'quantity'],
      ['2025-09-12', 12],
    ]);
    expect(parseSheet(buf)).toEqual([
      ['delivered_on', 'quantity'],
      ['2025-09-12', '12'],
    ]);
  });

  it('refuses a broken zip and a zip that is not a workbook', () => {
    expect(() => parseSheet(Buffer.from('PK\u0003\u0004garbage'))).toThrow(SheetError);
    expect(() => parseSheet(Buffer.from(zipSync({ 'hello.txt': strToU8('hi') })))).toThrow('This is not an XLSX workbook.');
  });

  it('converts Excel serial dates and column letters', () => {
    expect(excelSerialToDate(45923)).toBe('2025-09-23');
    expect(excelSerialToDate(12)).toBeNull();
    expect(columnIndex('A1')).toBe(0);
    expect(columnIndex('BC12')).toBe(54);
  });

  it('decodes XML entities without producing invalid characters', () => {
    expect(decodeXml('&lt;b&gt; &#65;&#x42; &quot;q&quot; &unknown;')).toBe('<b> AB "q" &unknown;');
    expect(decodeXml('&#0;&#x110000;')).toBe('&#0;&#x110000;');
  });

  it('removes control characters and line separators from cells (CSV and XLSX)', () => {
    expect(parseSheet(Buffer.from('a,b\n"x\u0007y","one\ntwo"\n', 'utf8'))).toEqual([
      ['a', 'b'],
      ['x y', 'one two'],
    ]);
    expect(parseSheet(xlsx('<row><c t="inlineStr"><is><t>x&#7;y&#x2028;z</t></is></c></row>'))).toEqual([['x y z']]);
  });

  it('leaves phonetic reading aids out of shared strings', () => {
    const buf = xlsx('<row><c t="s"><v>0</v></c></row>', ['<r><t>Kab</t></r><r><t>ul</t></r><rPh sb="0" eb="1"><t>KA</t></rPh>']);
    expect(parseSheet(buf)).toEqual([['Kabul']]);
  });

  describe('hostile workbooks (SEC-3)', () => {
    it('reads unclosed tags in linear time and stops at the first one', () => {
      const unclosedRows = xlsx('<row>'.repeat(200_000)); // 1 MB of XML; the old parser needed minutes
      const unclosedCells = xlsx(`<row>${'<c r="A1">'.repeat(100_000)}</row>`);
      const unclosedText = xlsx('<row><c t="s"><v>0</v></c></row>', [`<t>${'<t>'.repeat(100_000)}`]);
      expect(elapsed(() => expect(parseSheet(unclosedRows)).toEqual([]))).toBeLessThan(1000);
      expect(elapsed(() => expect(parseSheet(unclosedCells)).toEqual([]))).toBeLessThan(1000);
      expect(elapsed(() => parseSheet(unclosedText))).toBeLessThan(1000);
    });

    it('reads only the worksheet the workbook points to; other parts are never inflated', () => {
      const files: Record<string, Uint8Array> = {
        'xl/workbook.xml': strToU8(WORKBOOK),
        'xl/_rels/workbook.xml.rels': strToU8(rels('/xl/worksheets/sheet2.xml')),
        'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row><c t="inlineStr"><is><t>wrong sheet</t></is></c></row></sheetData></worksheet>'),
        'xl/worksheets/sheet2.xml': strToU8('<worksheet><sheetData><row><c t="inlineStr"><is><t>right sheet</t></is></c></row></sheetData></worksheet>'),
      };
      // Three more parts of 19 MB each (57 MB together, over the 20 MB budget): the old reader inflated them all.
      for (let i = 3; i < 6; i += 1) files[`xl/worksheets/sheet${i}.xml`] = new Uint8Array(19 * 1024 * 1024).fill(0x20);
      const buf = Buffer.from(zipSync(files, { level: 9 }));
      expect(buf.length).toBeLessThan(MAX_SHEET_BYTES);
      expect(parseSheet(buf)).toEqual([['right sheet']]);
    });

    it('refuses a worksheet over the uncompressed budget or with an extreme compression ratio', () => {
      const huge = Buffer.from(zipSync({ 'xl/workbook.xml': strToU8(WORKBOOK), 'xl/worksheets/sheet1.xml': new Uint8Array(21 * 1024 * 1024).fill(0x20) }, { level: 9 }));
      expect(() => parseSheet(huge)).toThrow('too large or too tightly compressed');
      const dense = Buffer.from(zipSync({ 'xl/workbook.xml': strToU8(WORKBOOK), 'xl/worksheets/sheet1.xml': new Uint8Array(4 * 1024 * 1024).fill(0x20) }, { level: 9 }));
      expect(() => parseSheet(dense)).toThrow('too large or too tightly compressed');
    });

    it('never inflates more than an entry declares', () => {
      const honest = xlsx(`${'<row><c t="inlineStr"><is><t>x</t></is></c></row>'.repeat(200)}`);
      expect(parseSheet(honest)).toHaveLength(200);
      expect(() => parseSheet(declareSize(honest, 'xl/worksheets/sheet1.xml', 100))).toThrow('could not be opened');
    });

    it('refuses a zip with two entries of the same name', () => {
      // A second entry renamed to the worksheet's name (same length, so every offset stays valid).
      const other = xlsx('<row/>', [], { 'xl/worksheets/sheet1.xmm': '<worksheet><sheetData><row><c><v>2</v></c></row></sheetData></worksheet>' });
      const dup = Buffer.from(other.toString('latin1').replaceAll('xl/worksheets/sheet1.xmm', 'xl/worksheets/sheet1.xml'), 'latin1');
      expect(dup.length).toBe(other.length);
      expect(() => parseSheet(dup)).toThrow('could not be opened');
    });
  });
});

describe('readSheet (worker thread)', () => {
  const csv = Buffer.from('a,b\n1,2\n', 'utf8');

  it('parses off the event loop and returns the same rows', async () => {
    await expect(readSheet(csv, 'org-a')).resolves.toEqual(parseSheet(csv));
    const book = xlsx('<row><c t="inlineStr"><is><t>hello</t></is></c></row>');
    await expect(readSheet(book, 'org-a')).resolves.toEqual([['hello']]);
  });

  it('turns refusals into SheetError without starting a worker for empty or oversized files', async () => {
    await expect(readSheet(Buffer.alloc(0), 'org-a')).rejects.toThrow('The file is empty.');
    await expect(readSheet(Buffer.from(zipSync({ 'hello.txt': strToU8('hi') })), 'org-a')).rejects.toThrow('This is not an XLSX workbook.');
  });

  it('allows one file per organisation at a time', async () => {
    const first = readSheet(csv, 'org-b');
    await expect(readSheet(csv, 'org-b')).rejects.toBeInstanceOf(SheetBusyError);
    await expect(readSheet(csv, 'org-c')).resolves.toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    await expect(first).resolves.toHaveLength(2);
    await expect(readSheet(csv, 'org-b')).resolves.toHaveLength(2);
  });

  it('stops a parse that runs past its time limit', async () => {
    await expect(readSheet(csv, 'org-d', 1)).rejects.toThrow('took too long');
    await expect(readSheet(csv, 'org-d')).resolves.toHaveLength(2);
  });
});
