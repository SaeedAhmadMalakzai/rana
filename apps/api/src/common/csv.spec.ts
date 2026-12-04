import { csvCell, toCsv } from './csv';

const unquote = (s: string): string => s.replace(/^"|"$/g, '').replace(/""/g, '"');

describe('csvCell (CSV injection protection, SEC-20)', () => {
  it.each(['=HYPERLINK("http://x")', '+1+1', '-2+3', '@SUM(A1)', '\tcmd', '\rcmd', '\ncmd', ' =1+1', '  @x', ' -1'])(
    'prefixes a cell that starts like a formula, also after blanks: %j',
    (v) => {
      expect(unquote(csvCell(v)).startsWith(`'`)).toBe(true);
    },
  );

  it.each(['x;=1+1', 'x\t=1+1', 'a,b', 'Kabul; Herat'])('quotes text with separators so it stays one cell: %j', (v) => {
    const cell = csvCell(v);
    expect(cell.startsWith('"') && cell.endsWith('"')).toBe(true);
    expect(unquote(cell)).toBe(v);
  });

  it('quotes every text cell', () => {
    expect(csvCell('plain')).toBe('"plain"');
    expect(csvCell('2025-09-10')).toBe('"2025-09-10"');
  });

  it('never prefixes or quotes numbers, including negative ones', () => {
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell(12)).toBe('12');
    expect(csvCell(Number.NaN)).toBe('');
  });

  it('escapes quotes and keeps line breaks inside the quoted cell', () => {
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
  });

  it('writes empty cells for null and joins arrays', () => {
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
    expect(csvCell(['Kunar', 'Nangarhar'])).toBe('"Kunar; Nangarhar"');
    expect(csvCell(true)).toBe('true');
  });
});

describe('toCsv', () => {
  it('writes a header and CRLF rows in column order', () => {
    expect(toCsv(['a', 'b'], [{ b: 2, a: '=1' }])).toBe(`"a","b"\r\n"'=1",2\r\n`);
  });
});
