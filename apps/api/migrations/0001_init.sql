-- ReliefLedger initial schema.
-- Invariants are enforced here (FKs, CHECKs, uniques) and again in the service layer.
-- Gap = Need - Delivered - Promised per item and district; the arithmetic lives in
-- src/gap/gap.math.ts, the raw sums come from the tables below.

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------------
-- Reference data: boundaries, baseline, catalogue
-- ---------------------------------------------------------------------------

CREATE TABLE provinces (
  pcode        text PRIMARY KEY CHECK (pcode ~ '^AF[0-9]{2}$'),
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  name_local   text,
  region_code  text,
  region_name  text,
  area_sqkm    numeric(12,3),
  geom         geometry(MultiPolygon, 4326),
  geom_simple  geometry(MultiPolygon, 4326),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER provinces_updated_at BEFORE UPDATE ON provinces FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE districts (
  pcode                    text PRIMARY KEY CHECK (pcode ~ '^AF[0-9]{4}$'),
  province_pcode           text NOT NULL REFERENCES provinces(pcode),
  name                     text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  name_local               text,
  adm_type                 text,
  area_sqkm                numeric(12,3),
  pcode_pre_2026           text,
  name_pre_2026            text,
  centre_lon               double precision CHECK (centre_lon BETWEEN -180 AND 180),
  centre_lat               double precision CHECK (centre_lat BETWEEN -90 AND 90),
  centre_name              text,
  centre_source            text CHECK (centre_source IN ('cod-ab', 'computed')),
  population               integer CHECK (population >= 0),
  population_year          smallint,
  rural                    integer CHECK (rural >= 0),
  urban                    integer CHECK (urban >= 0),
  women_18_59              integer CHECK (women_18_59 >= 0),
  men_18_59                integer CHECK (men_18_59 >= 0),
  women_60plus             integer CHECK (women_60plus >= 0),
  men_60plus               integer CHECK (men_60plus >= 0),
  children_0_17            integer CHECK (children_0_17 >= 0),
  households               integer CHECK (households >= 0),
  households_basis         text CHECK (households_basis IN ('old_district', 'apportioned_from_old_district')),
  female_headed_households integer CHECK (female_headed_households >= 0),
  people_with_disabilities integer CHECK (people_with_disabilities >= 0),
  children_under5          integer CHECK (children_under5 >= 0),
  elderly_65plus           integer CHECK (elderly_65plus >= 0),
  geom                     geometry(MultiPolygon, 4326),
  geom_simple              geometry(MultiPolygon, 4326),
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  CHECK ((centre_lon IS NULL) = (centre_lat IS NULL))
);
CREATE INDEX districts_province_idx ON districts (province_pcode);
CREATE INDEX districts_geom_gix ON districts USING gist (geom);
CREATE INDEX districts_name_trgm ON districts USING gin (name gin_trgm_ops);
CREATE TRIGGER districts_updated_at BEFORE UPDATE ON districts FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE items (
  code                text PRIMARY KEY CHECK (code ~ '^[A-Z0-9]+(-[A-Z0-9]+)*$' AND length(code) <= 40),
  name                text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  short_name          text NOT NULL CHECK (length(short_name) BETWEEN 1 AND 40),
  icon                text NOT NULL CHECK (icon IN ('tent','kit','food','hygiene','blanket','cash','winter','water','health','heat')),
  sector              text NOT NULL CHECK (length(sector) BETWEEN 1 AND 80),
  unit                text NOT NULL CHECK (length(unit) BETWEEN 1 AND 40),
  need_rule           text NOT NULL CHECK (need_rule IN ('per_family','per_person','per_destroyed_home','per_damaged_home','per_destroyed_home_person','service')),
  need_factor         integer NOT NULL CHECK (need_factor >= 0 AND need_factor <= 1000),
  standard            text CHECK (length(standard) <= 300),
  unit_cost_usd_cents bigint CHECK (unit_cost_usd_cents >= 0),
  in_grid             boolean NOT NULL DEFAULT false,
  sort_order          integer NOT NULL DEFAULT 0,
  status              text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved')),
  name_ps             text,
  name_fa             text,
  covers              text,
  duration            text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT items_service_has_no_factor CHECK (need_rule = 'service' OR need_factor > 0),
  CONSTRAINT items_grid_requires_approved CHECK (NOT in_grid OR (status = 'approved' AND need_rule <> 'service'))
);
CREATE TRIGGER items_updated_at BEFORE UPDATE ON items FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- Organisations and people
-- ---------------------------------------------------------------------------

CREATE TABLE organisations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug              text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) <= 120),
  name              text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  acronym           text CHECK (length(acronym) <= 40),
  type              text NOT NULL CHECK (type IN ('national_ngo','international_ngo','un_agency','red_cross_red_crescent','government','private_sector','coordination')),
  status            text NOT NULL CHECK (status IN ('listed','pending','verified','suspended')),
  website           text CHECK (length(website) <= 300),
  registration_no   text CHECK (length(registration_no) <= 80),
  hq_province_pcode text REFERENCES provinces(pcode),
  joined_at         timestamptz,
  provinces         text[] NOT NULL DEFAULT '{}',
  sectors           text[] NOT NULL DEFAULT '{}',
  first_year        smallint,
  last_year         smallint,
  source            text NOT NULL CHECK (source IN ('3w','join','demo','admin')),
  source_note       text,
  contact_name      text CHECK (length(contact_name) <= 120),
  status_note       text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX organisations_status_idx ON organisations (status);
CREATE INDEX organisations_name_trgm ON organisations USING gin (name gin_trgm_ops);
CREATE TRIGGER organisations_updated_at BEFORE UPDATE ON organisations FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE users (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email               citext NOT NULL UNIQUE CHECK (length(email) <= 254 AND email ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
  name                text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  phone               text CHECK (length(phone) <= 40),
  role                text NOT NULL CHECK (role IN ('member','org_admin','coordinator','admin')),
  org_id              uuid REFERENCES organisations(id),
  password_hash       text NOT NULL,
  status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  password_changed_at timestamptz,
  last_login_at       timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_org_required CHECK (role IN ('coordinator','admin') OR org_id IS NOT NULL)
);
CREATE INDEX users_org_idx ON users (org_id);
CREATE TRIGGER users_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE auth_challenges (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash   text NOT NULL,
  attempts    smallint NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  resends     smallint NOT NULL DEFAULT 0 CHECK (resends >= 0),
  expires_at  timestamptz NOT NULL,
  consumed_at timestamptz,
  dead_at     timestamptz,
  ip          inet,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_challenges_user_idx ON auth_challenges (user_id);
CREATE TRIGGER auth_challenges_updated_at BEFORE UPDATE ON auth_challenges FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE refresh_tokens (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id      uuid NOT NULL,
  token_hash     text NOT NULL UNIQUE,
  expires_at     timestamptz NOT NULL,
  rotated_at     timestamptz,
  replaced_by    uuid REFERENCES refresh_tokens(id),
  revoked_at     timestamptz,
  revoked_reason text,
  ip             inet,
  user_agent     text,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens (family_id);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);

CREATE TABLE password_resets (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Emergencies and damage figures
-- ---------------------------------------------------------------------------

CREATE TABLE emergencies (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug               text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) <= 120),
  title              text NOT NULL CHECK (length(title) BETWEEN 3 AND 160),
  hazard             text NOT NULL CHECK (hazard IN ('earthquake','flood','avalanche','landslide','extreme_cold','storm','drought','fire','extreme_heat','pest','other')),
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active','recovery','closed')),
  glide              text CHECK (length(glide) <= 40),
  usgs_id            text CHECK (length(usgs_id) <= 40),
  started_on         date NOT NULL,
  description        text NOT NULL DEFAULT '' CHECK (length(description) <= 5000),
  epicentre_lon      double precision CHECK (epicentre_lon BETWEEN -180 AND 180),
  epicentre_lat      double precision CHECK (epicentre_lat BETWEEN -90 AND 90),
  sources            jsonb NOT NULL DEFAULT '[]'::jsonb,
  declared_figures   jsonb,
  declared_by_org_id uuid REFERENCES organisations(id),
  created_by         uuid REFERENCES users(id),
  closed_at          timestamptz,
  is_demo            boolean NOT NULL DEFAULT false,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK ((epicentre_lon IS NULL) = (epicentre_lat IS NULL)),
  CHECK (jsonb_typeof(sources) = 'array')
);
CREATE TRIGGER emergencies_updated_at BEFORE UPDATE ON emergencies FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE emergency_districts (
  emergency_id    uuid NOT NULL REFERENCES emergencies(id) ON DELETE CASCADE,
  district_pcode  text NOT NULL REFERENCES districts(pcode),
  killed          integer NOT NULL DEFAULT 0 CHECK (killed >= 0),
  injured         integer NOT NULL DEFAULT 0 CHECK (injured >= 0),
  families        integer NOT NULL DEFAULT 0 CHECK (families >= 0),
  people          integer NOT NULL DEFAULT 0 CHECK (people >= 0),
  homes_destroyed integer NOT NULL DEFAULT 0 CHECK (homes_destroyed >= 0),
  homes_damaged   integer NOT NULL DEFAULT 0 CHECK (homes_damaged >= 0),
  source          text CHECK (length(source) <= 300),
  updated_by      uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (emergency_id, district_pcode)
);
CREATE INDEX emergency_districts_district_idx ON emergency_districts (district_pcode);
CREATE TRIGGER emergency_districts_updated_at BEFORE UPDATE ON emergency_districts FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- Places (villages)
-- ---------------------------------------------------------------------------

CREATE TABLE places (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_pcode    text NOT NULL REFERENCES districts(pcode),
  name              text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  name_local        text,
  lon               double precision CHECK (lon BETWEEN -180 AND 180),
  lat               double precision CHECK (lat BETWEEN -90 AND 90),
  geom              geometry(Point, 4326) GENERATED ALWAYS AS (
                      CASE WHEN lon IS NOT NULL AND lat IS NOT NULL
                           THEN ST_SetSRID(ST_MakePoint(lon, lat), 4326) END) STORED,
  source            text NOT NULL CHECK (source IN ('osm','gazetteer','field')),
  confirmed         boolean NOT NULL DEFAULT false,
  osm_id            text UNIQUE,
  osm_place_type    text,
  created_by_org_id uuid REFERENCES organisations(id),
  created_by        uuid REFERENCES users(id),
  client_id         uuid,
  merged_into_id    uuid REFERENCES places(id),
  removed_at        timestamptz,
  is_demo           boolean NOT NULL DEFAULT false,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK ((lon IS NULL) = (lat IS NULL)),
  CHECK (merged_into_id IS NULL OR merged_into_id <> id),
  UNIQUE (created_by_org_id, client_id)
);
CREATE INDEX places_district_idx ON places (district_pcode);
CREATE INDEX places_name_trgm ON places USING gin (name gin_trgm_ops);
CREATE INDEX places_updated_idx ON places (updated_at);
CREATE TRIGGER places_updated_at BEFORE UPDATE ON places FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Place-level damage figures from accepted assessments ("place-level need rows").
CREATE TABLE place_figures (
  emergency_id    uuid NOT NULL REFERENCES emergencies(id) ON DELETE CASCADE,
  place_id        uuid NOT NULL REFERENCES places(id),
  killed          integer NOT NULL DEFAULT 0 CHECK (killed >= 0),
  injured         integer NOT NULL DEFAULT 0 CHECK (injured >= 0),
  families        integer NOT NULL DEFAULT 0 CHECK (families >= 0),
  people          integer NOT NULL DEFAULT 0 CHECK (people >= 0),
  homes_destroyed integer NOT NULL DEFAULT 0 CHECK (homes_destroyed >= 0),
  homes_damaged   integer NOT NULL DEFAULT 0 CHECK (homes_damaged >= 0),
  source          text,
  assessment_id   uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (emergency_id, place_id)
);
CREATE TRIGGER place_figures_updated_at BEFORE UPDATE ON place_figures FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- Ledger: pledges, distributions, evidence
-- ---------------------------------------------------------------------------

CREATE TABLE pledges (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES organisations(id),
  emergency_id     uuid NOT NULL,
  district_pcode   text NOT NULL,
  place_id         uuid REFERENCES places(id),
  item_code        text NOT NULL REFERENCES items(code),
  quantity         integer NOT NULL CHECK (quantity > 0),
  expected_by      date,
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open','fulfilled','withdrawn','expired')),
  client_id        uuid NOT NULL,
  line_no          smallint NOT NULL CHECK (line_no BETWEEN 0 AND 49),
  request_hash     text NOT NULL,
  over_need_reason text CHECK (length(over_need_reason) <= 500),
  created_by       uuid REFERENCES users(id),
  is_demo          boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (emergency_id, district_pcode) REFERENCES emergency_districts (emergency_id, district_pcode),
  UNIQUE (org_id, client_id, line_no)
);
CREATE INDEX pledges_cell_idx ON pledges (emergency_id, district_pcode, item_code) WHERE status = 'open';
CREATE INDEX pledges_org_idx ON pledges (org_id, created_at DESC);
CREATE INDEX pledges_emergency_created_idx ON pledges (emergency_id, created_at DESC, id DESC);
CREATE INDEX pledges_updated_idx ON pledges (updated_at);
CREATE TRIGGER pledges_updated_at BEFORE UPDATE ON pledges FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE SEQUENCE distribution_ref_seq START 1;

CREATE TABLE distributions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference             text NOT NULL UNIQUE CHECK (reference ~ '^RL-[0-9]{2}-[0-9]{6}$'),
  org_id                uuid NOT NULL REFERENCES organisations(id),
  emergency_id          uuid NOT NULL,
  district_pcode        text NOT NULL,
  place_id              uuid REFERENCES places(id),
  delivered_on          date NOT NULL,
  households_reached    integer NOT NULL CHECK (households_reached > 0),
  level                 smallint NOT NULL DEFAULT 1 CHECK (level BETWEEN 1 AND 4),
  status                text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','verified','flagged','rejected')),
  third_party_confirmed boolean NOT NULL DEFAULT false,
  gps_lon               double precision CHECK (gps_lon BETWEEN -180 AND 180),
  gps_lat               double precision CHECK (gps_lat BETWEEN -90 AND 90),
  gps_accuracy_m        numeric(10,1) CHECK (gps_accuracy_m >= 0),
  note                  text CHECK (length(note) <= 500),
  recorded_offline      boolean NOT NULL DEFAULT false,
  recorded_at           timestamptz NOT NULL DEFAULT now(),
  client_id             uuid NOT NULL,
  request_hash          text NOT NULL,
  recorded_by           uuid REFERENCES users(id),
  recorded_by_name      text NOT NULL,
  flag_reason           text CHECK (length(flag_reason) <= 500),
  reject_reason         text CHECK (length(reject_reason) <= 500),
  verified_at           timestamptz,
  verified_by           uuid REFERENCES users(id),
  bulk_upload_id        uuid,
  is_demo               boolean NOT NULL DEFAULT false,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (emergency_id, district_pcode) REFERENCES emergency_districts (emergency_id, district_pcode),
  UNIQUE (org_id, client_id),
  CHECK ((gps_lon IS NULL) = (gps_lat IS NULL)),
  CHECK (level < 4 OR third_party_confirmed)
);
CREATE INDEX distributions_cell_idx ON distributions (emergency_id, district_pcode) WHERE status <> 'rejected';
CREATE INDEX distributions_org_idx ON distributions (org_id, recorded_at DESC, id DESC);
CREATE INDEX distributions_emergency_recorded_idx ON distributions (emergency_id, recorded_at DESC, id DESC);
CREATE INDEX distributions_queue_idx ON distributions (status, recorded_at DESC) WHERE status IN ('submitted','flagged');
CREATE INDEX distributions_place_idx ON distributions (place_id);
CREATE INDEX distributions_updated_idx ON distributions (updated_at);
CREATE TRIGGER distributions_updated_at BEFORE UPDATE ON distributions FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE distribution_lines (
  distribution_id uuid NOT NULL REFERENCES distributions(id) ON DELETE CASCADE,
  line_no         smallint NOT NULL CHECK (line_no BETWEEN 0 AND 9),
  item_code       text NOT NULL REFERENCES items(code),
  quantity        integer NOT NULL CHECK (quantity > 0),
  pledge_id       uuid REFERENCES pledges(id),
  PRIMARY KEY (distribution_id, line_no)
);
CREATE INDEX distribution_lines_pledge_idx ON distribution_lines (pledge_id) WHERE pledge_id IS NOT NULL;
CREATE INDEX distribution_lines_item_idx ON distribution_lines (item_code);

CREATE TABLE distribution_events (
  id              bigserial PRIMARY KEY,
  distribution_id uuid NOT NULL REFERENCES distributions(id) ON DELETE CASCADE,
  at              timestamptz NOT NULL DEFAULT now(),
  action          text NOT NULL CHECK (action IN ('submitted','edited','verified','flagged','rejected','level_changed')),
  by_user_id      uuid REFERENCES users(id),
  by_label        text NOT NULL,
  note            text,
  before          jsonb,
  after           jsonb
);
CREATE INDEX distribution_events_dist_idx ON distribution_events (distribution_id, at);
CREATE INDEX distribution_events_action_idx ON distribution_events (action, at DESC);

CREATE TABLE uploads (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              uuid NOT NULL REFERENCES organisations(id),
  kind                text NOT NULL CHECK (kind IN ('photo','signed_list')),
  client_id           uuid NOT NULL,
  storage_key         text NOT NULL CHECK (storage_key !~ '\.\.'),
  mime                text NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/heic','application/pdf')),
  size_bytes          integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 8388608),
  sha256              text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  gps_lon             double precision CHECK (gps_lon BETWEEN -180 AND 180),
  gps_lat             double precision CHECK (gps_lat BETWEEN -90 AND 90),
  gps_source          text CHECK (gps_source IN ('exif','client')),
  taken_at            timestamptz,
  district_pcode      text REFERENCES districts(pcode),
  gps_inside_district boolean,
  distribution_id     uuid REFERENCES distributions(id) ON DELETE SET NULL,
  created_by          uuid REFERENCES users(id),
  is_demo             boolean NOT NULL DEFAULT false,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CHECK ((gps_lon IS NULL) = (gps_lat IS NULL)),
  CHECK ((gps_lon IS NULL) = (gps_source IS NULL)),
  UNIQUE (org_id, client_id)
);
CREATE INDEX uploads_distribution_idx ON uploads (distribution_id);
CREATE TRIGGER uploads_updated_at BEFORE UPDATE ON uploads FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE distributions ADD COLUMN signed_list_upload_id uuid REFERENCES uploads(id);

CREATE TABLE assessments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organisations(id),
  client_id       uuid NOT NULL,
  request_hash    text NOT NULL,
  emergency_id    uuid NOT NULL,
  district_pcode  text NOT NULL,
  place_id        uuid REFERENCES places(id),
  assessed_on     date NOT NULL,
  families        integer NOT NULL CHECK (families >= 0),
  people          integer CHECK (people >= 0),
  homes_destroyed integer NOT NULL CHECK (homes_destroyed >= 0),
  homes_damaged   integer NOT NULL CHECK (homes_damaged >= 0),
  killed          integer CHECK (killed >= 0),
  injured         integer CHECK (injured >= 0),
  priority_needs  text[] NOT NULL DEFAULT '{}',
  note            text CHECK (length(note) <= 1000),
  gps_lon         double precision CHECK (gps_lon BETWEEN -180 AND 180),
  gps_lat         double precision CHECK (gps_lat BETWEEN -90 AND 90),
  gps_accuracy_m  numeric(10,1) CHECK (gps_accuracy_m >= 0),
  status          text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','accepted','rejected')),
  decided_by      uuid REFERENCES users(id),
  decided_at      timestamptz,
  created_by      uuid REFERENCES users(id),
  created_by_name text,
  is_demo         boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (emergency_id, district_pcode) REFERENCES emergency_districts (emergency_id, district_pcode),
  UNIQUE (org_id, client_id),
  CHECK ((gps_lon IS NULL) = (gps_lat IS NULL))
);
CREATE INDEX assessments_emergency_idx ON assessments (emergency_id, created_at DESC, id DESC);
CREATE TRIGGER assessments_updated_at BEFORE UPDATE ON assessments FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE bulk_uploads (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organisations(id),
  user_id       uuid NOT NULL REFERENCES users(id),
  file_sha256   text NOT NULL,
  rows_total    integer NOT NULL CHECK (rows_total >= 0),
  rows_valid    integer NOT NULL CHECK (rows_valid >= 0 AND rows_valid <= rows_total),
  payload       jsonb NOT NULL,
  errors        jsonb NOT NULL,
  expires_at    timestamptz NOT NULL,
  committed_at  timestamptz,
  created_count integer,
  skipped_count integer,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bulk_uploads_org_idx ON bulk_uploads (org_id, created_at DESC);
CREATE TRIGGER bulk_uploads_updated_at BEFORE UPDATE ON bulk_uploads FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- Notifications and audit
-- ---------------------------------------------------------------------------

CREATE TABLE notifications (
  id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at      timestamptz NOT NULL DEFAULT now(),
  kind    text NOT NULL,
  title   text NOT NULL,
  body    text NOT NULL,
  link    text,
  read_at timestamptz
);
CREATE INDEX notifications_user_idx ON notifications (user_id, at DESC);

CREATE TABLE audit_log (
  id            bigserial PRIMARY KEY,
  at            timestamptz NOT NULL DEFAULT now(),
  actor_user_id uuid REFERENCES users(id),
  actor_role    text,
  actor_org_id  uuid,
  action        text NOT NULL,
  entity        text NOT NULL,
  entity_id     text,
  before        jsonb,
  after         jsonb,
  ip            inet,
  request_id    text
);
CREATE INDEX audit_log_entity_idx ON audit_log (entity, entity_id, at DESC);

-- The audit log is append-only.
CREATE OR REPLACE FUNCTION audit_log_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END $$;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();

-- ---------------------------------------------------------------------------
-- Public context data: incident history, funding flows
-- ---------------------------------------------------------------------------

CREATE TABLE incidents (
  id                   bigserial PRIMARY KEY,
  row_hash             text NOT NULL UNIQUE,
  incident_date        date NOT NULL,
  year                 smallint NOT NULL,
  hazard               text NOT NULL CHECK (hazard IN ('earthquake','flood','avalanche','landslide','extreme_cold','storm','drought','fire','extreme_heat','pest','other')),
  hazard_raw           text,
  province_name_raw    text,
  district_name_raw    text,
  province_pcode       text REFERENCES provinces(pcode),
  district_pcode       text REFERENCES districts(pcode),
  match_method         text CHECK (match_method IN ('exact','alias','part','fuzzy')),
  killed               integer NOT NULL DEFAULT 0 CHECK (killed >= 0),
  injured              integer NOT NULL DEFAULT 0 CHECK (injured >= 0),
  families_affected    integer NOT NULL DEFAULT 0 CHECK (families_affected >= 0),
  individuals_affected integer NOT NULL DEFAULT 0 CHECK (individuals_affected >= 0),
  houses_damaged       integer NOT NULL DEFAULT 0 CHECK (houses_damaged >= 0),
  houses_destroyed     integer NOT NULL DEFAULT 0 CHECK (houses_destroyed >= 0),
  source_file          text
);
CREATE INDEX incidents_district_idx ON incidents (district_pcode, incident_date DESC);

CREATE TABLE funding_flows (
  id                text PRIMARY KEY,
  version           integer,
  date              date,
  status            text NOT NULL,
  flow_type         text,
  boundary          text,
  amount_usd        bigint NOT NULL CHECK (amount_usd >= 0),
  original_amount   numeric(20,2),
  original_currency text,
  donor             text NOT NULL,
  donor_type        text,
  recipient         text NOT NULL,
  recipient_type    text,
  sectors           text[] NOT NULL DEFAULT '{}',
  plan              text,
  fts_emergency     text,
  description       text,
  source_file       text
);
CREATE INDEX funding_flows_recipient_idx ON funding_flows (lower(recipient));

CREATE TABLE emergency_funding_flows (
  emergency_id uuid NOT NULL REFERENCES emergencies(id) ON DELETE CASCADE,
  flow_id      text NOT NULL REFERENCES funding_flows(id),
  matched_by   text NOT NULL,
  PRIMARY KEY (emergency_id, flow_id)
);

-- ---------------------------------------------------------------------------
-- Service metadata
-- ---------------------------------------------------------------------------

CREATE TABLE app_meta (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER app_meta_updated_at BEFORE UPDATE ON app_meta FOR EACH ROW EXECUTE FUNCTION set_updated_at();
