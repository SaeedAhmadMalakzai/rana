import { fileYear, hazardCode, parseIncidentCsv, pickSnapshotFiles, resolveIncidentDates } from './incident-files';

describe('resolveIncidentDates', () => {
  it('reads a date whose order is certain on its own', () => {
    expect(resolveIncidentDates(['31/03/2026', '3/31/2026', '22-01-2026', '15.02.2020'])).toEqual(['2026-03-31', '2026-03-31', '2026-01-22', '2020-02-15']);
  });

  it('gives an ambiguous date the order of the nearest certain row, so a file that switches order part-way is read right', () => {
    // Month/day block, then day/month block, as in the January to August 2026 file.
    const raw = ['3/30/2026', '4/1/2026', '3/31/2026', '31/03/2026', '01/04/2026', '11/03/2026', '13/04/2026'];
    expect(resolveIncidentDates(raw)).toEqual(['2026-03-30', '2026-04-01', '2026-03-31', '2026-03-31', '2026-04-01', '2026-03-11', '2026-04-13']);
  });

  it('breaks a tie between two certain rows in favour of the row before', () => {
    expect(resolveIncidentDates(['3/30/2026', '01/04/2026', '30/03/2026'])).toEqual(['2026-03-30', '2026-01-04', '2026-03-30']);
  });

  it('reads a file with no certain row as day/month', () => {
    expect(resolveIncidentDates(['01/02/2019', '03/04/2019'])).toEqual(['2019-02-01', '2019-04-03']);
  });

  it('reads ISO dates, spreadsheet timestamps, two-digit years and Excel serial numbers', () => {
    expect(resolveIncidentDates(['2012-01-03 00:00:00', '2017-01-04', '25-08-21', '43831'])).toEqual(['2012-01-03', '2017-01-04', '2021-08-25', '2020-01-01']);
  });

  it('gives null for text that is not a date or a day that is not on the calendar', () => {
    expect(resolveIncidentDates(['', 'n/a', '31/02/2026', '2026-13-01', null, undefined])).toEqual([null, null, null, null, null, null]);
  });
});

describe('pickSnapshotFiles', () => {
  const may = 'afghanistan-natural-disaster-incidents-from-january-to-may-2026.csv';
  const august = 'afghanistan-natural-disaster-incidents-from-january-to-august-2026.csv';
  const y2025 = 'afghanistan-natural-disaster-incidents-from-january-to-december-2025.csv';
  const y2012 = 'afg-naturaldisasters2012-ocha-iom-201406may01.xlsx';

  it('keeps only the file that reaches furthest into each year', () => {
    expect([...pickSnapshotFiles([may, august, y2025, y2012])].sort()).toEqual([y2012, august, y2025].sort());
  });

  it('does not depend on the order the files are given in', () => {
    expect(pickSnapshotFiles([august, may])).toEqual(pickSnapshotFiles([may, august]));
  });

  it('keeps a file whose name states no year', () => {
    expect(pickSnapshotFiles(['incidents.csv', may])).toEqual(new Set(['incidents.csv', may]));
  });

  it('reads the reporting year as the first 20xx in the name', () => {
    expect(fileYear(y2012)).toBe(2012);
    expect(fileYear('notes.csv')).toBeNull();
  });
});

describe('hazardCode', () => {
  it('maps the publisher wording to a hazard code', () => {
    expect(hazardCode('Flood / flash flood')).toBe('flood');
    expect(hazardCode('Heavy Snowfall')).toBe('extreme_cold');
    expect(hazardCode('Land Slide / Mudflow')).toBe('landslide');
    expect(hazardCode('Earthquake')).toBe('earthquake');
    expect(hazardCode('Sandstorm')).toBe('storm');
    expect(hazardCode('Epidemic')).toBe('other');
    expect(hazardCode(null)).toBe('other');
  });
});

describe('parseIncidentCsv', () => {
  const FILE = 'afghanistan-natural-disaster-incidents-from-january-to-august-2026.csv';
  const HEADER = 'REGION,PROV_CODE,PROV_NAME,DIST_CODE,DIST_NAME,INC_DATE,INC_TYPE,Persons_killed,Persons_injured,Families_affected,Individuals_affected,Houses_damaged,Houses_destroyed';
  const HXL = '#adm1 +name +en,#adm2 +code,#adm2 +name +en,#adm3 +code,#adm3 +name +en,#cause +date,#cause +type,#affected +killed +num,#affected +injured +num,#affected +families +num,#affected +individuals +num,#damaged+houses+num,#destroyed+houses+num';

  it('reads the rows under the header, skips the tag row and fills the derived columns', () => {
    const csv = [HEADER, HXL, 'Eastern,6,Nangarhar,605,Behsud,3/30/2026,Flood / flash flood,2,1,"1,200",8400,30,12'].join('\n');
    expect(parseIncidentCsv(csv, FILE)).toEqual([
      {
        region: 'Eastern', province_code_raw: '6', province_name: 'Nangarhar', district_code_raw: '605', district_name: 'Behsud', incident_date_raw: '3/30/2026',
        hazard_type_raw: 'Flood / flash flood', killed: '2', injured: '1', families_affected: '1200', individuals_affected: '8400', houses_damaged: '30', houses_destroyed: '12',
        source_file: FILE, incident_date: '2026-03-30', hazard: 'flood', province_pcode: 'AF06', district_pcode_pre_2026: 'AF0605',
      },
    ]);
  });

  it('finds the header under note rows and accepts the older column names', () => {
    const csv = ['Natural disaster incidents,,,,', 'Source: OCHA,,,,', 'Prov_Na_Eng,Dist_Na_Eng,Inc_Date,Inc_Type,Dead,Aff_Fam', 'Kunar,Nurgal,25-08-21,Flash Flood,3,40'].join('\n');
    const rows = parseIncidentCsv(csv, 'afghanistan-natural-disaster-incidents-from-january-to-july-2021.csv');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ province_name: 'Kunar', district_name: 'Nurgal', incident_date: '2021-08-25', killed: '3', families_affected: '40', hazard: 'flood', injured: '' });
  });

  it('drops a row that repeats an earlier row exactly and keeps one that differs', () => {
    const row = 'Eastern,6,Nangarhar,605,Behsud,3/30/2026,Flood / flash flood,0,0,5,35,5,0';
    const csv = [HEADER, row, row, row.replace(',5,35,5,0', ',6,42,6,0')].join('\n');
    expect(parseIncidentCsv(csv, FILE).map((r) => r.families_affected)).toEqual(['5', '6']);
  });

  it('skips rows with no incident type and leaves the date empty when it cannot be read', () => {
    const csv = [HEADER, 'Eastern,6,Nangarhar,605,Behsud,3/30/2026,,0,0,5,35,5,0', 'Eastern,6,Nangarhar,605,Behsud,soon,Flood,0,0,5,35,5,0'].join('\n');
    const rows = parseIncidentCsv(csv, FILE);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.incident_date).toBe('');
  });

  it('returns nothing for a file without an incident type column', () => {
    expect(parseIncidentCsv('a,b,c\n1,2,3\n', FILE)).toEqual([]);
  });
});
