import { fileEndDate, fixSwappedDate } from './incident-files';

describe('fileEndDate', () => {
  it('reads the last covered month from OCHA yearly file names', () => {
    expect(fileEndDate('afghanistan-natural-disaster-incidents-from-january-to-august-2026.csv')).toBe('2026-08-31');
    expect(fileEndDate('afghanistan-natural-disaster-incidents-from-1-january-to-31-dec-2016.csv')).toBe('2016-12-31');
    expect(fileEndDate('afghanistan-natural-disaster-incidents-from-january-to-february-2024.csv')).toBe('2024-02-29');
  });

  it('returns null when the name states no range', () => {
    expect(fileEndDate('afg-naturaldisasters2012-ocha-iom-201406may01.xlsx')).toBeNull();
    expect(fileEndDate('')).toBeNull();
  });
});

describe('fixSwappedDate', () => {
  const limit = '2026-08-31';

  it('keeps dates inside the covered range', () => {
    expect(fixSwappedDate('2026-03-05', '3/5/2026', limit)).toBe('2026-03-05');
  });

  it('reads an out-of-range ambiguous date as day/month', () => {
    expect(fixSwappedDate('2026-12-05', '12/05/2026', limit)).toBe('2026-05-12');
    expect(fixSwappedDate('2026-10-04', '10/04/2026', limit)).toBe('2026-04-10');
  });

  it('leaves unambiguous or unparseable raw dates alone', () => {
    expect(fixSwappedDate('2026-12-15', '12/15/2026', limit)).toBe('2026-12-15');
    expect(fixSwappedDate('2021-08-03', '03-08-21', '2021-07-31')).toBe('2021-08-03');
    expect(fixSwappedDate('2026-12-05', undefined, limit)).toBe('2026-12-05');
  });

  it('does not swap when the other reading is also out of range', () => {
    expect(fixSwappedDate('2026-11-12', '11/12/2026', limit)).toBe('2026-11-12');
  });
});
