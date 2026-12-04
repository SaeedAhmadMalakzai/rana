-- 0012: hazard and risk context per district (2026-11-21). Three read-only tables filled by
-- `pnpm seed:reference` from data/processed/risk_districts_heigit.csv (scripts/build_risk.py),
-- risk_districts_climada.csv (scripts/build_geo.py risk) and risk_national.csv:
--   risk_datasets  one row per source: who, which years, method, licence
--   risk_district  per-district measures. HeiGIT counts are moved from its 401 districts to the
--                  457 districts like other counts (basis same/split/merged); CLIMADA figures are
--                  counted from the points inside each district's outline (basis 'points').
--   risk_national  INFORM Risk for Afghanistan: national only, never spread over districts.
-- Risk is context: kept apart from events and from the need, delivered and promised figures.
-- Recorded in docs/API_CONTRACT.md "Changes during build" (2026-11-21).

CREATE TABLE risk_datasets (
  key          text PRIMARY KEY CHECK (key ~ '^[a-z0-9-]{2,40}$'),
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  publisher    text NOT NULL CHECK (length(publisher) BETWEEN 1 AND 160),
  geography    text NOT NULL CHECK (geography IN ('district','national')),
  -- As the publisher states it, e.g. 'Floods seen from 2000 to 2018'.
  period_label text NOT NULL CHECK (length(period_label) BETWEEN 1 AND 80),
  method       text NOT NULL CHECK (length(method) BETWEEN 1 AND 1000),
  licence      text NOT NULL CHECK (length(licence) BETWEEN 1 AND 200),
  url          text CHECK (url ~ '^https://'),
  sort         smallint NOT NULL UNIQUE
);

CREATE TABLE risk_district (
  dataset        text NOT NULL REFERENCES risk_datasets(key) ON DELETE CASCADE,
  district_pcode text NOT NULL REFERENCES districts(pcode),
  measure        text NOT NULL CHECK (measure IN (
                   'population','children_u15','children_u15_flood_rp100','rural_population','rural_near_road','population_hospital_1h',
                   'flood_cells','flood_km2','quake_points','quake_mmi_max')),
  value          numeric(14,2) NOT NULL CHECK (value >= 0),
  basis          text NOT NULL CHECK (basis IN ('same','split','merged','points')),
  source_pcodes  text[] NOT NULL CHECK (cardinality(source_pcodes) >= 1),
  PRIMARY KEY (dataset, district_pcode, measure)
);
CREATE INDEX risk_district_pcode_idx ON risk_district (district_pcode);

CREATE TABLE risk_national (
  dataset        text NOT NULL REFERENCES risk_datasets(key) ON DELETE CASCADE,
  measure        text NOT NULL CHECK (measure IN ('risk_class','global_rank','overall_risk','hazard_exposure_risk','vulnerability_risk','coping_capacity_risk')),
  value          numeric(8,2) NOT NULL CHECK (value >= 0),
  reference_from date NOT NULL,
  reference_to   date NOT NULL,
  PRIMARY KEY (dataset, measure),
  CHECK (reference_from <= reference_to)
);

-- Loaded by the seed (owner role) only; the application role reads.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON risk_datasets, risk_district, risk_national FROM relief_ledger_app;
GRANT SELECT ON risk_datasets, risk_district, risk_national TO relief_ledger_app;
