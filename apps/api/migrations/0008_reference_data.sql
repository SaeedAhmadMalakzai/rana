-- 0008: more public reference data (2026-11-21). Four read-only tables filled by
-- `pnpm seed:reference` from data/processed/ (allowed in production, re-runnable):
--   district_needs      people in need and severity per district (Humanitarian Needs 2026, JIAF)
--   org_presence        organisations that reported operational presence per district and sector (OCHA 3W)
--   district_facilities health facilities and schools mapped in OpenStreetMap, counted per district
--   damage_assessments  UNOSAT satellite building-damage counts per analysis and district
-- The sources report pre-2026 district codes; the seed maps them to the 457 districts and
-- says how on every row (basis / source_pcodes). Nothing here is entered through the API:
-- the application role may only read these tables.
-- Recorded in docs/API_CONTRACT.md "Changes during build" (2026-11-21).

CREATE TABLE district_needs (
  district_pcode text NOT NULL REFERENCES districts(pcode),
  year           smallint NOT NULL CHECK (year BETWEEN 2020 AND 2100),
  sector         text NOT NULL CHECK (sector IN ('overall','cccm','education','shelter','food_security','health','nutrition','protection','wash')),
  pin            integer CHECK (pin >= 0),
  severity       smallint CHECK (severity BETWEEN 1 AND 5),
  -- same: one old district became this district; split: the old district's people in need
  -- shared out by 2027 population; merged: more than one old district fell into this one.
  basis          text NOT NULL CHECK (basis IN ('same','split','merged')),
  source_pcodes  text[] NOT NULL CHECK (cardinality(source_pcodes) >= 1),
  source         text NOT NULL CHECK (length(source) BETWEEN 1 AND 300),
  published_on   date NOT NULL,
  PRIMARY KEY (district_pcode, year, sector)
);

CREATE TABLE org_presence (
  org_id          uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  district_pcode  text NOT NULL REFERENCES districts(pcode),
  sector          text NOT NULL CHECK (sector IN ('Education','Food security','Health','Nutrition','Protection','Shelter and NFI','WASH')),
  first_quarter   text NOT NULL CHECK (first_quarter ~ '^[0-9]{4}Q[1-4]$'),
  last_quarter    text NOT NULL CHECK (last_quarter ~ '^[0-9]{4}Q[1-4]$'),
  quarters        smallint NOT NULL CHECK (quarters >= 1),
  -- The district code(s) as reported; shared = the reported district is now split into several,
  -- so the organisation may work in only some of them.
  source_pcodes   text[] NOT NULL CHECK (cardinality(source_pcodes) >= 1),
  shared          boolean NOT NULL,
  source          text NOT NULL CHECK (length(source) BETWEEN 1 AND 300),
  PRIMARY KEY (org_id, district_pcode, sector),
  CHECK (last_quarter >= first_quarter)
);
CREATE INDEX org_presence_district_idx ON org_presence (district_pcode, last_quarter DESC);

CREATE TABLE district_facilities (
  district_pcode text NOT NULL REFERENCES districts(pcode),
  kind           text NOT NULL CHECK (kind IN ('health','education')),
  category       text NOT NULL CHECK (category IN ('hospital','clinic','pharmacy','other','school','higher')),
  mapped         integer NOT NULL CHECK (mapped > 0),
  source         text NOT NULL CHECK (length(source) BETWEEN 1 AND 300),
  snapshot_on    date NOT NULL,
  PRIMARY KEY (district_pcode, kind, category),
  CHECK ((kind = 'health') = (category IN ('hospital','clinic','pharmacy','other')))
);

CREATE TABLE damage_assessments (
  analysis       text NOT NULL CHECK (length(analysis) BETWEEN 1 AND 120),
  district_pcode text NOT NULL REFERENCES districts(pcode),
  event_code     text NOT NULL CHECK (event_code ~ '^[A-Z]{2}[0-9]{8}[A-Z]{3}$'),
  hazard         text NOT NULL CHECK (hazard IN ('earthquake','flood','landslide')),
  event_on       date NOT NULL,
  area           text NOT NULL CHECK (length(area) BETWEEN 1 AND 120),
  sensor         text NOT NULL CHECK (length(sensor) BETWEEN 1 AND 60),
  image_on       date NOT NULL,
  destroyed      integer NOT NULL DEFAULT 0 CHECK (destroyed >= 0),
  severe         integer NOT NULL DEFAULT 0 CHECK (severe >= 0),
  moderate       integer NOT NULL DEFAULT 0 CHECK (moderate >= 0),
  possible       integer NOT NULL DEFAULT 0 CHECK (possible >= 0),
  damaged        integer NOT NULL DEFAULT 0 CHECK (damaged >= 0),
  source         text NOT NULL CHECK (length(source) BETWEEN 1 AND 300),
  source_url     text CHECK (length(source_url) <= 500),
  PRIMARY KEY (analysis, district_pcode),
  CHECK (image_on >= event_on),
  CHECK (destroyed + severe + moderate + possible + damaged > 0)
);
CREATE INDEX damage_assessments_district_idx ON damage_assessments (district_pcode, event_on);

-- 0005's default privileges gave the application role write access to new tables; these are
-- loaded by the seed (owner role) only.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON district_needs, org_presence, district_facilities, damage_assessments FROM relief_ledger_app;
GRANT SELECT ON district_needs, org_presence, district_facilities, damage_assessments TO relief_ledger_app;
