import type { Pool, PoolClient } from 'pg';
import { env, Env, isLoopbackHost } from '../config/env';
import { seedDemo } from './demo';
import { loadRealEmergencies } from './real-emergencies';
import { loadDamageAssessments, loadFacilities, loadNeeds, loadPresence } from './reference-context';
import { loadDisplacement } from './displacement';
import { loadFloodExtents } from './flood-extents';
import { loadRisk } from './risk';
import { loadVillageEstimates } from './village-estimates';
import { loadAdmin, loadEarthquakes, loadFunding, loadGdacs, loadIncidents, loadItems, loadOrganisations3w, loadOsmPlaces, Log } from './reference';

/**
 * Seeds (decision 11, DB-11). Each run is one transaction under a transaction advisory
 * lock, so two seeds cannot run at once, and every step is an upsert: safe to run again.
 *
 * - reference: districts and population, items, 3W organisations, incidents, FTS funding,
 *   hazard feeds, OSM villages, people in need (JIAF 2026), 3W presence per district,
 *   OSM health facilities and schools, UNOSAT damage counts, village model estimates,
 *   displacement (IOM DTM, IDMC), UNOSAT flood areas, hazard and risk context (HeiGIT,
 *   CLIMADA, INFORM) and past emergencies from public records (no ledger).
 *   Allowed in production.
 * - demo: the reference data plus the demo emergencies, organisations, accounts, pledges
 *   and deliveries. Never in production.
 */
async function inSeedTransaction(pool: Pool, fn: (client: PoolClient) => Promise<void>): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('relief-ledger:seed'))`);
    await fn(client);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function loadReference(client: PoolClient, log: Log): Promise<void> {
  await loadAdmin(client, log);
  await loadItems(client, log);
  await loadOrganisations3w(client, log);
  await loadIncidents(client, log);
  await loadFunding(client, log);
  await loadEarthquakes(client, log);
  await loadGdacs(client, log);
  await loadOsmPlaces(client, log);
  await loadNeeds(client, log);
  await loadPresence(client, log);
  await loadFacilities(client, log);
  await loadDamageAssessments(client, log);
  await loadVillageEstimates(client, log);
  await loadDisplacement(client, log);
  await loadFloodExtents(client, log);
  await loadRisk(client, log);
  await loadRealEmergencies(client, log);
}

/** Reference data only (allowed in production). */
export function runReferenceSeed(pool: Pool, log: Log): Promise<void> {
  return inSeedTransaction(pool, (client) => loadReference(client, log));
}

/** Reference and demo data. Refuses production whatever called it. */
export function runSeed(pool: Pool, password: string, log: Log): Promise<void> {
  if (env().NODE_ENV === 'production') return Promise.reject(new Error('The demo seed never runs when NODE_ENV=production.'));
  return inSeedTransaction(pool, async (client) => {
    await loadReference(client, log);
    await seedDemo(client, password, log);
  });
}

/** Why the demo seed must not run against `url`, or null (decision 3). Exported for tests. */
export function demoSeedRefusal(e: Pick<Env, 'NODE_ENV' | 'ALLOW_SEED' | 'SEED_PASSWORD'>, url: string): string | null {
  if (e.NODE_ENV === 'production') return 'The demo seed never runs when NODE_ENV=production.';
  if (!e.ALLOW_SEED) return 'The demo seed needs ALLOW_SEED=true in apps/api/.env.';
  if (!e.SEED_PASSWORD) return 'SEED_PASSWORD is not set in apps/api/.env.';
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return 'The database URL is not valid.';
  }
  if (!isLoopbackHost(host)) return 'The demo seed only writes to a database on this machine (localhost).';
  return null;
}
