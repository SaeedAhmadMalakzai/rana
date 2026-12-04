import { REAL_EMERGENCIES } from './real-emergencies';
import { orgIdFrom3w } from './reference';
import { DAMAGE_EVENTS, needsRowFromCsv, NEEDS_SECTORS, PRESENCE_SECTORS, unosatEventDate } from './reference-context';

describe('needs rows from the JIAF table', () => {
  it('reads people in need and severity per sector, and drops a severity outside 1–5', () => {
    const csv: Record<string, string> = { district_pcode_pre_2026: ' AF0101 ', pin: '1045018', severity: '3' };
    for (const s of NEEDS_SECTORS) {
      csv[`pin_${s}`] = s === 'cccm' ? '' : '10';
      csv[`severity_${s}`] = s === 'wash' ? '9' : '2';
    }
    const row = needsRowFromCsv(csv);
    expect(row.pcodePre2026).toBe('AF0101');
    expect(row.pin.overall).toBe(1045018);
    expect(row.pin.cccm).toBeNull();
    expect(row.pin.health).toBe(10);
    expect(row.severity.overall).toBe(3);
    expect(row.severity.wash).toBeNull();
    expect(row.severity.health).toBe(2);
  });
});

describe('3W presence sectors', () => {
  it('names every cluster code the 2024–2026 files use with an organisation sector', () => {
    for (const code of ['EDUCATION_OP', 'EiE_OP', 'ESNFI_OP', 'SLSC_OP', 'FSAC_OP', 'HEALTH_OP', 'NUTRITION_OP', 'PROTECTION_OP', 'WASH_OP']) {
      expect(PRESENCE_SECTORS[code]).toEqual(expect.any(String));
    }
    expect(PRESENCE_SECTORS.SLSC_OP).toBe('Shelter and NFI');
  });

  it('derives the same organisation id as the 3W organisation loader', () => {
    expect(orgIdFrom3w('  WeWorld - GVC ', 'WEWORLD')).toBe(orgIdFrom3w('WeWorld - GVC', ' WEWORLD '));
    expect(orgIdFrom3w('WeWorld - GVC', '')).toBe(orgIdFrom3w('WeWorld - GVC', null));
    expect(orgIdFrom3w('WeWorld - GVC', 'WEWORLD')).not.toBe(orgIdFrom3w('WeWorld - GVC', null));
  });
});

describe('UNOSAT events', () => {
  it('reads the event date from the code', () => {
    expect(unosatEventDate('EQ20220622AFG')).toBe('2022-06-22');
    expect(unosatEventDate('FL20240512AFG')).toBe('2024-05-12');
    expect(unosatEventDate('EQ2022062AFG')).toBeNull();
  });

  it('knows every event the builder reads, each with a public page', () => {
    for (const [code, e] of Object.entries(DAMAGE_EVENTS)) {
      expect(unosatEventDate(code)).not.toBeNull();
      expect(e.url).toMatch(/^https:\/\/data\.humdata\.org\/dataset\//);
    }
  });
});

describe('past emergencies from public records', () => {
  it('have unique slugs, GLIDE and USGS ids, and close after they start', () => {
    const slugs = REAL_EMERGENCIES.map((e) => e.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    const glides = REAL_EMERGENCIES.map((e) => e.glide).filter(Boolean);
    expect(new Set(glides).size).toBe(glides.length);
    for (const e of REAL_EMERGENCIES) {
      expect(e.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(e.from <= e.to).toBe(true);
      expect(e.closedAt.slice(0, 10) > e.from).toBe(true);
      expect(e.description).toMatch(/no delivery or promise records/);
      expect(e.sources.length).toBeGreaterThan(0);
    }
  });

  it('keep the closing dates Herat 2023 and the 2024 floods had before', () => {
    expect(REAL_EMERGENCIES.find((e) => e.slug === 'herat-earthquakes-2023')?.closedAt).toBe('2024-04-30T00:00:00Z');
    expect(REAL_EMERGENCIES.find((e) => e.slug === 'north-floods-2024')?.closedAt).toBe('2024-09-30T00:00:00Z');
  });

  // 22 Nov 2026: the site shows public records only, so a production seed must carry the Kunar
  // earthquake itself (it used to exist only in the demo seed) and every event must be a recognised one.
  it('include the 2025 Kunar–Nangarhar earthquake, closed, from its OCHA incident window', () => {
    const kunar = REAL_EMERGENCIES.find((e) => e.slug === 'kunar-nangarhar-earthquake-2025');
    expect(kunar).toMatchObject({
      glide: 'EQ-2025-000153-AFG', usgsId: 'us7000qsvj', from: '2025-08-31', to: '2025-09-01',
      provinces: ['AF06', 'AF07', 'AF15'], closedAt: '2026-02-28T00:00:00Z',
    });
    expect(kunar?.funding?.not).toEqual(expect.arrayContaining(['herat', 'balkh']));
  });

  it('are all recognised events: each has a GLIDE number', () => {
    for (const e of REAL_EMERGENCIES) expect(e.glide).toMatch(/^[A-Z]{2}-\d{4}-\d{6}-AFG$/);
  });
});
