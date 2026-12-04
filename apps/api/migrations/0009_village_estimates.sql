-- 0009: village-level model estimates (2026-11-21). Two read-only tables filled by
-- `pnpm seed:reference` from data/processed/village_estimates.csv and village_damage_unosat.csv
-- (built by `python3 -I scripts/build_geo.py villages`, allowed in production, re-runnable):
--   village_estimates  per OpenStreetMap place: people in the part of its district that is closer
--                      to it than to any other mapped place (WorldPop 2026 grid, scaled so each
--                      district adds up to its COD-PS 2027 population) and OSM buildings there
--   village_damage     UNOSAT damaged structures in that same area, one row per analysis
-- A model estimate, never a count: the API and pages say so. Only per-village results are kept;
-- grid cells, building outlines and damage points stay out of the database.
-- Recorded in docs/API_CONTRACT.md "Changes during build" (2026-11-21).

CREATE TABLE village_estimates (
  place_id        uuid PRIMARY KEY REFERENCES places(id) ON DELETE CASCADE,
  district_pcode  text NOT NULL REFERENCES districts(pcode),
  -- WorldPop 2026 people in the area, scaled to the district's population; null when the grid
  -- has nobody in the whole district (nothing to share out).
  people          integer CHECK (people >= 0),
  grid_people     numeric(12,1) NOT NULL CHECK (grid_people >= 0),
  buildings       integer NOT NULL CHECK (buildings >= 0),
  area_km2        numeric(10,2) NOT NULL CHECK (area_km2 >= 0),
  population_year smallint NOT NULL CHECK (population_year BETWEEN 2020 AND 2100),
  source          text NOT NULL CHECK (length(source) BETWEEN 1 AND 300)
);
CREATE INDEX village_estimates_district_idx ON village_estimates (district_pcode, people DESC NULLS LAST);

CREATE TABLE village_damage (
  place_id    uuid NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  analysis    text NOT NULL CHECK (length(analysis) BETWEEN 1 AND 120),
  event_code  text NOT NULL CHECK (event_code ~ '^[A-Z]{2}[0-9]{8}[A-Z]{3}$'),
  destroyed   integer NOT NULL DEFAULT 0 CHECK (destroyed >= 0),
  structures  integer NOT NULL CHECK (structures > 0),
  PRIMARY KEY (place_id, analysis),
  CHECK (destroyed <= structures)
);

-- Loaded by the seed (owner role) only; the application role reads.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON village_estimates, village_damage FROM relief_ledger_app;
GRANT SELECT ON village_estimates, village_damage TO relief_ledger_app;
