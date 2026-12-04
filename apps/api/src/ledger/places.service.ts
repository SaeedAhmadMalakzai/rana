import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { DbService } from '../db/db.service';
import { queryOne } from '../db/pool';
import { AuthContext } from '../auth/decorators';
import { conflict, invalid } from '../common/problem';
import { SEED_NAMESPACE, uuidv5 } from '../common/ids';
import { PlaceInput, TPlaceRef } from '../contract/schemas';
import { createFieldPlace } from './ledger.repo';
import { gpsInsideDistrict } from './geo';
import { PLACE_COLUMNS, PlaceRow, toPlaceRef } from './views';

/** Key for createFieldPlace: places made through POST /places never collide with ones made inside a delivery. */
const placeKey = (orgId: string, clientId: string): string => `${orgId}:places:${clientId}`;

@Injectable()
export class PlacesService {
  constructor(private readonly db: DbService) {}

  /** A field village (unconfirmed, visible to its organisation until coordination confirms it). Same clientId = same place (200). */
  async create(auth: AuthContext, input: z.infer<typeof PlaceInput>): Promise<{ created: boolean; body: TPlaceRef }> {
    const orgId = auth.orgId!;
    const name = input.name.trim();
    const clientId = uuidv5(`place:${placeKey(orgId, input.clientId)}`, SEED_NAMESPACE);
    const existing = await queryOne<PlaceRow>(this.db.pool, `SELECT ${PLACE_COLUMNS} FROM places WHERE created_by_org_id = $1 AND client_id = $2`, [orgId, clientId]);
    if (existing) {
      if (existing.name !== name || existing.district_pcode !== input.districtPcode) {
        throw conflict('This clientId was already used for another village. Make a new clientId.', [{ field: 'clientId', message: 'Already used.' }]);
      }
      return { created: false, body: toPlaceRef(existing) };
    }
    if (!(await queryOne(this.db.pool, `SELECT 1 FROM districts WHERE pcode = $1`, [input.districtPcode]))) {
      throw invalid([{ field: 'districtPcode', message: 'Unknown district.' }]);
    }
    if (input.lon != null && input.lat != null && (await gpsInsideDistrict(this.db.pool, input.districtPcode, input.lon, input.lat)) === false) {
      throw invalid([{ field: 'lon', message: 'These coordinates are outside the district (more than 2 km from its border).' }]);
    }
    const id = await createFieldPlace(this.db.pool, auth, input.districtPcode, { name, lon: input.lon, lat: input.lat }, placeKey(orgId, input.clientId));
    const row = await queryOne<PlaceRow>(this.db.pool, `SELECT ${PLACE_COLUMNS} FROM places WHERE id = $1`, [id]);
    return { created: true, body: toPlaceRef(row!) };
  }
}
