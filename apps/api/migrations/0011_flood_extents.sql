-- 0011: UNOSAT flood and mudflow areas (2026-11-21). One read-only table filled by
-- `pnpm seed:reference` from data/processed/flood_extents_unosat.csv (built by
-- `python3 -I scripts/build_geo.py floods`):
--   flood_extents  one row per UNOSAT layer: water or mudflow seen on one satellite image, or the
--                  area that image covered (analysis_extent). The outline is simplified for
--                  drawing (25 m); area_km2 is measured on the full UNOSAT outline.
-- CC BY-SA: anything derived from these outlines carries the same licence; the API says so.
-- Recorded in docs/API_CONTRACT.md "Changes during build" (2026-11-21).

CREATE TABLE flood_extents (
  layer           text PRIMARY KEY CHECK (layer ~ '^[A-Za-z0-9_]{3,80}$'),
  event_code      text NOT NULL CHECK (event_code ~ '^[A-Z]{2}[0-9]{8}[A-Z]{3}$'),
  kind            text NOT NULL CHECK (kind IN ('flood','mudflow','analysis_extent')),
  place           text NOT NULL CHECK (length(place) BETWEEN 1 AND 120),
  sensor          text NOT NULL CHECK (length(sensor) BETWEEN 1 AND 60),
  image_on        date NOT NULL,
  area_km2        numeric(10,3) NOT NULL CHECK (area_km2 >= 0),
  district_pcodes text[] NOT NULL,
  geom            geometry(MultiPolygon, 4326) NOT NULL CHECK (ST_IsValid(geom)),
  source          text NOT NULL CHECK (length(source) BETWEEN 1 AND 300),
  licence         text NOT NULL CHECK (length(licence) BETWEEN 1 AND 200),
  url             text CHECK (url ~ '^https://')
);

-- Loaded by the seed (owner role) only; the application role reads.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON flood_extents FROM relief_ledger_app;
GRANT SELECT ON flood_extents TO relief_ledger_app;
