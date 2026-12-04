-- Contract v1.1 (docs/API_CONTRACT_v1.1.md): new statuses, corrections, replies,
-- invitations, sessions, notification settings, item change proposals,
-- assessment review fields and the stored USGS feed. Additive only.

-- People ----------------------------------------------------------------------
ALTER TABLE users ADD COLUMN job_title text CHECK (length(job_title) <= 120);
ALTER TABLE users ADD COLUMN signin_paused_until timestamptz;

ALTER TABLE auth_challenges ADD COLUMN last_sent_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE auth_challenges ADD COLUMN client text CHECK (client IN ('web','ios','android'));

ALTER TABLE refresh_tokens ADD COLUMN client text CHECK (client IN ('web','ios','android'));
ALTER TABLE refresh_tokens ADD COLUMN device text CHECK (length(device) <= 120);
ALTER TABLE refresh_tokens ADD COLUMN place text CHECK (length(place) <= 120);

CREATE TABLE user_notification_settings (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  settings   jsonb NOT NULL CHECK (jsonb_typeof(settings) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER user_notification_settings_updated_at BEFORE UPDATE ON user_notification_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE org_invitations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organisations(id),
  email       citext NOT NULL CHECK (length(email) <= 254 AND email ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  job_title   text CHECK (length(job_title) <= 120),
  role        text NOT NULL CHECK (role IN ('member','org_admin')),
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  accepted_at timestamptz,
  revoked_at  timestamptz,
  user_id     uuid REFERENCES users(id),
  created_by  uuid REFERENCES users(id),
  is_demo     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX org_invitations_open_uq ON org_invitations (org_id, email) WHERE accepted_at IS NULL AND revoked_at IS NULL;
CREATE TRIGGER org_invitations_updated_at BEFORE UPDATE ON org_invitations FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- A coordinator inviting an organisation that is not on ReliefLedger yet.
CREATE TABLE organisation_invitations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_name   text NOT NULL CHECK (length(org_name) BETWEEN 2 AND 200),
  email      citext NOT NULL CHECK (length(email) <= 254 AND email ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
  org_id     uuid REFERENCES organisations(id),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Organisations ------------------------------------------------------------------
ALTER TABLE organisations ADD COLUMN contact_email citext CHECK (length(contact_email) <= 254);
ALTER TABLE organisations ADD COLUMN founded_year smallint CHECK (founded_year BETWEEN 1900 AND 2100);
ALTER TABLE organisations ADD COLUMN networks text[] NOT NULL DEFAULT '{}';
ALTER TABLE organisations ADD COLUMN clusters text[] NOT NULL DEFAULT '{}';
ALTER TABLE organisations ADD COLUMN aliases text[] NOT NULL DEFAULT '{}';
ALTER TABLE organisations ADD COLUMN merged_into_id uuid REFERENCES organisations(id);
ALTER TABLE organisations ADD CONSTRAINT organisations_not_merged_into_self CHECK (merged_into_id IS NULL OR merged_into_id <> id);

-- Emergencies --------------------------------------------------------------------
ALTER TABLE emergencies DROP CONSTRAINT emergencies_status_check;
ALTER TABLE emergencies ADD CONSTRAINT emergencies_status_check CHECK (status IN ('draft','active','recovery','closed'));
ALTER TABLE emergencies ADD COLUMN magnitude numeric(3,1) CHECK (magnitude BETWEEN 0 AND 10);
ALTER TABLE emergencies ADD COLUMN lead_org_id uuid REFERENCES organisations(id);
ALTER TABLE emergencies ADD COLUMN damage_source text CHECK (length(damage_source) <= 300);
ALTER TABLE emergencies ADD COLUMN tracked_items text[];

-- Places -------------------------------------------------------------------------
ALTER TABLE places ADD COLUMN code text UNIQUE CHECK (code ~ '^AF[0-9]{4}-[0-9]{4}$');

-- Items --------------------------------------------------------------------------
ALTER TABLE items ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version >= 1);
ALTER TABLE items ADD COLUMN season jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(season) = 'array');

CREATE TABLE item_changes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_code     text NOT NULL REFERENCES items(code),
  changes       jsonb NOT NULL CHECK (jsonb_typeof(changes) = 'object'),
  reason        text NOT NULL CHECK (length(reason) BETWEEN 3 AND 500),
  status        text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','rejected')),
  proposed_by   uuid NOT NULL REFERENCES users(id),
  decided_by    uuid REFERENCES users(id),
  decided_at    timestamptz,
  decision_note text CHECK (length(decision_note) <= 500),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (decided_by IS NULL OR decided_by <> proposed_by)
);
CREATE INDEX item_changes_item_idx ON item_changes (item_code, created_at DESC);
CREATE TRIGGER item_changes_updated_at BEFORE UPDATE ON item_changes FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE item_history (
  id         bigserial PRIMARY KEY,
  item_code  text NOT NULL REFERENCES items(code),
  version    integer NOT NULL,
  at         timestamptz NOT NULL DEFAULT now(),
  by_user_id uuid REFERENCES users(id),
  by_label   text NOT NULL,
  changes    jsonb NOT NULL,
  reason     text,
  UNIQUE (item_code, version)
);

-- Pledges ------------------------------------------------------------------------
ALTER TABLE pledges DROP CONSTRAINT pledges_status_check;
ALTER TABLE pledges ADD CONSTRAINT pledges_status_check CHECK (status IN ('draft','open','fulfilled','withdrawn','expired'));
ALTER TABLE pledges ADD COLUMN funded_by text CHECK (length(funded_by) <= 200);
ALTER TABLE pledges ADD COLUMN public_note text CHECK (length(public_note) <= 300);
ALTER TABLE pledges ADD COLUMN fulfilled_on date;

-- Distributions ------------------------------------------------------------------
ALTER TABLE distributions DROP CONSTRAINT distributions_status_check;
ALTER TABLE distributions ADD CONSTRAINT distributions_status_check
  CHECK (status IN ('pending_approval','submitted','verified','flagged','rejected','withdrawn'));
ALTER TABLE distributions ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version >= 1);
ALTER TABLE distributions ADD COLUMN withdrawn_reason text CHECK (length(withdrawn_reason) BETWEEN 10 AND 300);
ALTER TABLE distributions ADD COLUMN withdrawn_at timestamptz;
ALTER TABLE distributions ADD COLUMN reached_women integer CHECK (reached_women >= 0);
ALTER TABLE distributions ADD COLUMN reached_men integer CHECK (reached_men >= 0);
ALTER TABLE distributions ADD COLUMN reached_girls integer CHECK (reached_girls >= 0);
ALTER TABLE distributions ADD COLUMN reached_boys integer CHECK (reached_boys >= 0);
ALTER TABLE distributions ADD COLUMN female_headed_families integer CHECK (female_headed_families >= 0);
ALTER TABLE distributions ADD COLUMN people_with_disabilities integer CHECK (people_with_disabilities >= 0);
ALTER TABLE distributions ADD COLUMN recorded_via text CHECK (recorded_via IN ('web','ios','android','bulk'));
ALTER TABLE distributions ADD COLUMN approved_by uuid REFERENCES users(id);
ALTER TABLE distributions ADD COLUMN approved_at timestamptz;
ALTER TABLE distributions ADD CONSTRAINT distributions_withdrawn_has_reason CHECK (status <> 'withdrawn' OR withdrawn_reason IS NOT NULL);
CREATE INDEX distributions_counted_idx ON distributions (emergency_id, district_pcode) WHERE status IN ('submitted','verified','flagged');

ALTER TABLE distribution_events DROP CONSTRAINT distribution_events_action_check;
ALTER TABLE distribution_events ADD CONSTRAINT distribution_events_action_check CHECK (action IN (
  'submitted','edited','verified','flagged','rejected','level_changed','withdrawn','sent_for_approval','approved',
  'correction_proposed','correction_accepted','correction_declined','replied','asked'));
ALTER TABLE distribution_events ADD COLUMN changes jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(changes) = 'array');

CREATE TABLE distribution_corrections (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  distribution_id uuid NOT NULL REFERENCES distributions(id) ON DELETE CASCADE,
  item_code       text NOT NULL REFERENCES items(code),
  field           text NOT NULL CHECK (field IN ('quantity','householdsReached')),
  from_value      integer NOT NULL CHECK (from_value >= 0),
  to_value        integer NOT NULL CHECK (to_value > 0),
  note            text CHECK (length(note) <= 500),
  status          text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','accepted','declined')),
  proposed_by     uuid REFERENCES users(id),
  proposed_by_label text NOT NULL,
  reply           text CHECK (length(reply) <= 1000),
  decided_by      uuid REFERENCES users(id),
  decided_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX distribution_corrections_open_uq ON distribution_corrections (distribution_id) WHERE status = 'proposed';
CREATE TRIGGER distribution_corrections_updated_at BEFORE UPDATE ON distribution_corrections FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE distribution_replies (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  distribution_id uuid NOT NULL REFERENCES distributions(id) ON DELETE CASCADE,
  at              timestamptz NOT NULL DEFAULT now(),
  by_user_id      uuid REFERENCES users(id),
  by_label        text NOT NULL,
  org_label       text NOT NULL,
  message         text NOT NULL CHECK (length(message) BETWEEN 1 AND 1000)
);
CREATE INDEX distribution_replies_dist_idx ON distribution_replies (distribution_id, at);

-- Assessments ---------------------------------------------------------------------
ALTER TABLE assessments DROP CONSTRAINT assessments_status_check;
UPDATE assessments SET status = 'in_review' WHERE status = 'submitted';
UPDATE assessments SET status = 'sent_back' WHERE status = 'rejected';
ALTER TABLE assessments ALTER COLUMN status SET DEFAULT 'in_review';
ALTER TABLE assessments ADD CONSTRAINT assessments_status_check CHECK (status IN ('in_review','accepted','sent_back'));
ALTER TABLE assessments ADD COLUMN access text CHECK (access IN ('truck','small_car','on_foot','cut_off'));
ALTER TABLE assessments ADD COLUMN method text CHECK (method IN ('observed','elder_or_shura','phone','walk_through'));
ALTER TABLE assessments ADD COLUMN confidence text CHECK (confidence IN ('low','medium','high'));
ALTER TABLE assessments ADD COLUMN villages jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(villages) = 'array');
ALTER TABLE assessments ADD COLUMN reviewer_note text CHECK (length(reviewer_note) <= 1000);

-- Stored hazard feed (USGS catalogue from data/processed) ---------------------------
CREATE TABLE earthquakes (
  event_id     text PRIMARY KEY CHECK (length(event_id) <= 40),
  time_utc     timestamptz NOT NULL,
  magnitude    numeric(3,1) NOT NULL,
  mag_type     text,
  place        text,
  lat          double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lon          double precision NOT NULL CHECK (lon BETWEEN -180 AND 180),
  depth_km     double precision,
  alert        text,
  felt_reports integer,
  mmi          double precision,
  url          text
);
CREATE INDEX earthquakes_time_idx ON earthquakes (time_utc DESC);
