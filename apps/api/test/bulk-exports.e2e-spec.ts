import type { NestExpressApplication } from '@nestjs/platform-express';
import { strToU8, zipSync } from 'fflate';
import type { Pool } from 'pg';
import { BULK_COLUMNS } from '../src/ledger/bulk.service';
import { bearer, createApp, expectProblem, FLOODS, http, KUNAR, Session, signIn, testPool, USERS, uuid } from './helpers';

/**
 * Bulk upload (CSV and XLSX, validate then commit) and the open-data exports,
 * including private "mine" exports and CSV injection protection.
 * Writes go to the floods emergency, district Deh Bala (AF0610).
 */
describe('bulk upload and exports', () => {
  let app: NestExpressApplication;
  let db: Pool;
  let farida: Session;
  let laila: Session;
  let nasrin: Session;
  let admin: Session;
  let placeA: string;
  let placeB: string;
  const DISTRICT = 'AF0610';

  beforeAll(async () => {
    app = await createApp();
    db = testPool();
    [farida, laila, nasrin, admin] = await Promise.all([signIn(app, USERS.farida), signIn(app, USERS.laila), signIn(app, USERS.nasrin), signIn(app, USERS.admin)]);
    const { rows } = await db.query<{ name: string }>(
      `SELECT name FROM places WHERE district_pcode = $1 AND confirmed AND merged_into_id IS NULL AND removed_at IS NULL AND length(name) >= 8 ORDER BY name LIMIT 2`,
      [DISTRICT],
    );
    [placeA, placeB] = [rows[0]!.name, rows[1]!.name];
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  const csv = (rows: string[][]): Buffer => Buffer.from([BULK_COLUMNS.join(','), ...rows.map((r) => r.join(','))].join('\n'), 'utf8');
  const validate = (session: Session | null, file: Buffer, name = 'deliveries.csv') => {
    const req = http(app).post('/v1/distributions/bulk/validate');
    if (session) req.set(bearer(session));
    return req.field('emergencySlug', FLOODS).attach('file', file, { filename: name });
  };

  describe('bulk upload', () => {
    it('serves the template to anyone', async () => {
      const res = await http(app).get('/v1/distributions/bulk/template.csv');
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/csv/);
      // Every cell is quoted (SEC-20); the header reads the same in any spreadsheet.
      expect(res.text.split(/\r?\n/)[0]).toBe(BULK_COLUMNS.map((c) => `"${c}"`).join(','));
    });

    it('validates, refuses to commit with errors, commits ready rows once', async () => {
      const file = csv([
        ['2025-08-10', DISTRICT, placeA, 'NFI-BLANKET', '8', '4', '', 'Blankets'],
        ['2025-08-10', DISTRICT, placeA, 'WASH-HYG-KIT', '4', '4', '', 'Kits'],
        ['2025-08-11', DISTRICT, placeB.slice(0, -1), 'NFI-BLANKET', '2', '2', '', ''],
        ['2025-08-12', 'AF0101', placeA, 'NFI-BLANKET', '2', '2', '', ''],
        ['=cmd|calc!A1', DISTRICT, placeA, 'NFI-BLANKET', '2', '2', '', ''],
      ]);
      const v = await validate(farida, file);
      expect(v.status).toBe(200);
      expect(v.body).toMatchObject({ rows: 5, valid: 2 });
      expect(v.body.preview).toHaveLength(1);
      expect(v.body.preview[0].lines).toHaveLength(2);
      expect(v.body.preview[0].note).toBe('Blankets / Kits');
      const errors = v.body.errors as { row: number; field: string; suggestion: string | null }[];
      expect(errors.map((e) => [e.row, e.field])).toEqual([
        [4, 'place_name'],
        [5, 'district_pcode'],
        [6, 'delivered_on'],
      ]);
      expect(errors[0]!.suggestion).toBe(placeB);

      const uploadId = v.body.uploadId as string;
      expectProblem(await http(app).post('/v1/distributions/bulk/commit').set(bearer(farida)).send({ uploadId }), 422, 'validation');
      expectProblem(await http(app).post('/v1/distributions/bulk/commit').set(bearer(laila)).send({ uploadId, readyOnly: true }), 404, 'not_found');

      const first = await http(app).post('/v1/distributions/bulk/commit').set(bearer(farida)).send({ uploadId, readyOnly: true });
      expect(first.status).toBe(200);
      // Rows 2 and 3 are one delivery with two lines (DB-23: the rows of the file are reported).
      expect(first.body).toEqual({ created: 1, skippedDuplicates: 0, createdRows: [2, 3], skippedRows: [], failedRows: [] });
      const again = await http(app).post('/v1/distributions/bulk/commit').set(bearer(farida)).send({ uploadId, readyOnly: true });
      expect(again.body).toEqual(first.body);
      const { rows } = await db.query<{ n: number; via: string }>(
        `SELECT count(*)::int AS n, min(recorded_via) AS via FROM distributions WHERE bulk_upload_id = $1`,
        [uploadId],
      );
      expect(rows[0]).toEqual({ n: 1, via: 'bulk' });
    });

    it('skips rows that were already recorded when the same file is uploaded again', async () => {
      const file = csv([['2025-08-13', DISTRICT, placeA, 'NFI-BLANKET', '6', '3', '', '']]);
      const one = await validate(farida, file);
      expect((await http(app).post('/v1/distributions/bulk/commit').set(bearer(farida)).send({ uploadId: one.body.uploadId })).body).toEqual({
        created: 1, skippedDuplicates: 0, createdRows: [2], skippedRows: [], failedRows: [],
      });
      const two = await validate(farida, file);
      expect((await http(app).post('/v1/distributions/bulk/commit').set(bearer(farida)).send({ uploadId: two.body.uploadId })).body).toEqual({
        created: 0, skippedDuplicates: 1, createdRows: [], skippedRows: [2], failedRows: [],
      });
    });

    it('reads XLSX files', async () => {
      const sheet =
        `<row r="1">${BULK_COLUMNS.map((c, i) => `<c r="${String.fromCharCode(65 + i)}1" t="inlineStr"><is><t>${c}</t></is></c>`).join('')}</row>` +
        `<row r="2"><c r="A2"><v>45884</v></c><c r="B2" t="inlineStr"><is><t>${DISTRICT}</t></is></c><c r="C2" t="inlineStr"><is><t>${placeB}</t></is></c>` +
        `<c r="D2" t="inlineStr"><is><t>FOOD-BASKET-1M</t></is></c><c r="E2"><v>3</v></c><c r="F2"><v>3</v></c></row>`;
      const file = Buffer.from(
        zipSync({
          'xl/workbook.xml': strToU8('<workbook xmlns:r="r"><sheets><sheet name="A" sheetId="1" r:id="rId1"/></sheets></workbook>'),
          'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
          'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData>${sheet}</sheetData></worksheet>`),
        }),
      );
      const v = await validate(farida, file, 'deliveries.xlsx');
      expect(v.status).toBe(200);
      expect(v.body).toMatchObject({ rows: 1, valid: 1, errors: [] });
      expect(v.body.preview[0]).toMatchObject({ deliveredOn: '2025-08-15', householdsReached: 3, lines: [{ itemCode: 'FOOD-BASKET-1M', quantity: 3 }] });
    });

    it('accepts a delivery date one day after the application\'s today, not two (2026-11-20)', async () => {
      // The demo clock reads 2025-09-12 in the tests. Validation only: nothing is committed.
      const v = await validate(
        farida,
        csv([
          ['2025-09-13', DISTRICT, placeA, 'NFI-BLANKET', '3', '3', '', ''],
          ['2025-09-14', DISTRICT, placeA, 'NFI-BLANKET', '3', '3', '', ''],
        ]),
      );
      expect(v.status).toBe(200);
      expect(v.body).toMatchObject({ rows: 2, valid: 1 });
      expect((v.body.errors as { row: number; field: string; message: string }[]).map((e) => [e.row, e.field, e.message])).toEqual([
        [3, 'delivered_on', 'The delivery date cannot be in the future.'],
      ]);
    });

    it('refuses files without the template header, coordinators and anonymous callers', async () => {
      expectProblem(await validate(farida, Buffer.from('date,where\n2025-08-01,x\n')), 400, 'validation');
      expectProblem(await validate(nasrin, csv([])), 403, 'forbidden');
      expectProblem(await validate(null, csv([])), 401, 'unauthenticated');
    });
  });

  describe('exports', () => {
    it('lists every dataset with its licence and a past update time', async () => {
      const res = await http(app).get('/v1/exports');
      expect(res.status).toBe(200);
      const items = res.body.items as { dataset: string; licence: string; updatedAt: string | null; formats: string[] }[];
      expect(items.map((i) => i.dataset).sort()).toEqual(
        ['baseline', 'boundaries', 'distributions', 'earthquakes', 'emergencies', 'funding', 'grid', 'incidents', 'items', 'organisations', 'pledges'].sort(),
      );
      for (const i of items) {
        expect(i.licence.length).toBeGreaterThan(3);
        if (i.updatedAt) expect(Date.parse(i.updatedAt)).toBeLessThanOrEqual(Date.now());
      }
    });

    it('exports the grid as CSV and JSON with source and licence on every row', async () => {
      const csvRes = await http(app).get(`/v1/exports/grid.csv?emergency=${KUNAR}`);
      expect(csvRes.status).toBe(200);
      expect(csvRes.headers['content-disposition']).toMatch(/attachment/);
      const [header, ...rows] = csvRes.text.trim().split(/\r\n/);
      expect(header).toContain('source');
      expect(header).toContain('licence');
      expect(rows.length).toBeGreaterThan(0);

      const json = await http(app).get(`/v1/exports/grid.json?emergency=${KUNAR}`);
      expect(json.body).toMatchObject({ dataset: 'grid', licence: expect.any(String), rows: expect.any(Array) });
      expect(json.body.rows.every((r: { source?: string; licence?: string }) => r.source && r.licence)).toBe(true);

      const geo = await http(app).get('/v1/exports/boundaries.geojson?emergency=' + KUNAR);
      expect(geo.status).toBe(200);
      expect(JSON.parse(geo.text).type).toBe('FeatureCollection');
    });

    it('keeps private fields out of public exports and puts them in "mine"', async () => {
      const pub = await http(app).get(`/v1/exports/distributions.csv?emergency=${FLOODS}`);
      expect(pub.status).toBe(200);
      const pubHeader = pub.text.split(/\r\n/)[0]!;
      expect(pubHeader).not.toMatch(/gps_lon|recorded_by|client_id|note/);

      expectProblem(await http(app).get(`/v1/exports/distributions.csv?mine=true`), 401, 'unauthenticated');
      expectProblem(await http(app).get(`/v1/exports/distributions.csv?mine=true`).set(bearer(admin)), 403, 'forbidden');
      expectProblem(await http(app).get(`/v1/exports/grid.csv?mine=true`).set(bearer(farida)), 400, 'validation');
      expectProblem(await http(app).get(`/v1/exports/secrets.csv`), 404, 'not_found');

      const mine = await http(app).get(`/v1/exports/distributions.csv?mine=true&emergency=${FLOODS}`).set(bearer(farida));
      expect(mine.status).toBe(200);
      expect(mine.headers['cache-control']).toBe('private, no-store');
      expect(mine.text.split(/\r\n/)[0]).toMatch(/note.*gps_lon/);
    });

    it('neutralises spreadsheet formulas in exported cells', async () => {
      const note = '=HYPERLINK("http://evil.example","open")';
      const created = await http(app)
        .post('/v1/distributions')
        .set(bearer(farida))
        .send({ clientId: uuid(), emergencySlug: FLOODS, districtPcode: DISTRICT, deliveredOn: '2025-08-20', householdsReached: 1, lines: [{ itemCode: 'NFI-BLANKET', quantity: 1 }], note });
      expect(created.status).toBe(201);
      const mine = await http(app).get(`/v1/exports/distributions.csv?mine=true&emergency=${FLOODS}`).set(bearer(farida));
      expect(mine.text).toContain(`"'=HYPERLINK(""http://evil.example"",""open"")"`);
      expect(mine.text).not.toMatch(/(^|,)=HYPERLINK/m);
      // Another organisation's private export never contains it.
      const theirs = await http(app).get(`/v1/exports/distributions.csv?mine=true&emergency=${FLOODS}`).set(bearer(laila));
      expect(theirs.text).not.toContain('evil.example');
    });
  });
});
