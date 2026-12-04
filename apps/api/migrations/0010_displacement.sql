-- 0010: displacement figures from IOM DTM and IDMC (2026-11-21). Three read-only tables filled by
-- `pnpm seed:reference` from data/processed/displacement_districts_iom.csv and
-- displacement_national.csv (built by `python3 -I scripts/build_displacement.py`):
--   displacement_datasets  one row per source file or round: who, when, method, licence
--   displacement_district  IOM district figures moved from IOM's 401 districts to the 457 districts
--                          (basis / source_pcodes say how, as for district_needs)
--   displacement_national  IDMC national series per year; IOM flow monitoring per border crossing
--                          and month
-- These use IOM's and IDMC's own geography and method. They are context only: never added to,
-- or compared as equal with, the need, delivered or promised figures.
-- Recorded in docs/API_CONTRACT.md "Changes during build" (2026-11-21).

CREATE TABLE displacement_datasets (
  key            text PRIMARY KEY CHECK (key ~ '^[a-z0-9-]{2,40}$'),
  name           text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  publisher      text NOT NULL CHECK (length(publisher) BETWEEN 1 AND 120),
  geography      text NOT NULL CHECK (geography IN ('district','national','border_crossing')),
  collected_from date NOT NULL,
  collected_to   date NOT NULL,
  -- As the publisher states it, e.g. 'September to December 2022'.
  period_label   text NOT NULL CHECK (length(period_label) BETWEEN 1 AND 80),
  method         text NOT NULL CHECK (length(method) BETWEEN 1 AND 1000),
  licence        text NOT NULL CHECK (length(licence) BETWEEN 1 AND 200),
  url            text CHECK (url ~ '^https://'),
  sort           smallint NOT NULL UNIQUE,
  CHECK (collected_from <= collected_to)
);

CREATE TABLE displacement_district (
  dataset        text NOT NULL REFERENCES displacement_datasets(key) ON DELETE CASCADE,
  district_pcode text NOT NULL REFERENCES districts(pcode),
  category       text NOT NULL CHECK (category IN ('idp_arrivals','idp_departures','idp_returns','returns_from_abroad','out_migrants')),
  -- 'total' (whole period of the dataset), a year, or a span of years such as '2012-2018'.
  period         text NOT NULL CHECK (period ~ '^(total|[0-9]{4}|[0-9]{4}-[0-9]{4})$'),
  people         integer NOT NULL CHECK (people >= 0),
  basis          text NOT NULL CHECK (basis IN ('same','split','merged')),
  source_pcodes  text[] NOT NULL CHECK (cardinality(source_pcodes) >= 1),
  PRIMARY KEY (dataset, district_pcode, category, period)
);
CREATE INDEX displacement_district_pcode_idx ON displacement_district (district_pcode);

CREATE TABLE displacement_national (
  dataset   text NOT NULL REFERENCES displacement_datasets(key) ON DELETE CASCADE,
  -- A year ('2024') or a month ('2024-05').
  period    text NOT NULL CHECK (period ~ '^[0-9]{4}(-[0-9]{2})?$'),
  category  text NOT NULL CHECK (category IN ('new_conflict','stock_conflict','new_disaster','new_disaster_by_hazard','border_inflow','border_outflow')),
  -- The hazard (IDMC by hazard) or the border crossing (IOM flow monitoring); '' otherwise.
  detail    text NOT NULL DEFAULT '' CHECK (length(detail) <= 80),
  people    integer NOT NULL CHECK (people >= 0),
  PRIMARY KEY (dataset, period, category, detail)
);

-- Loaded by the seed (owner role) only; the application role reads.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON displacement_datasets, displacement_district, displacement_national FROM relief_ledger_app;
GRANT SELECT ON displacement_datasets, displacement_district, displacement_national TO relief_ledger_app;
