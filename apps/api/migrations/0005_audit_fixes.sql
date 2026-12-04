-- 0005: fixes from the 2026-11-20 audits (docs/audit/SECURITY_AUDIT.md, docs/audit/DATA_AUDIT.md)
-- and the decisions in docs/audit/FIX_PLAN.md. Behaviour changes are recorded in
-- docs/API_CONTRACT.md "Changes during build" (2026-11-20).

-- ===========================================================================
-- History that cannot be rewritten (decision 9, DB-3, DB-4)
-- ===========================================================================

CREATE OR REPLACE FUNCTION append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '42501';
END $$;

CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log FOR EACH STATEMENT EXECUTE FUNCTION append_only();
-- The actor stays recorded as an id even when the account is later removed (a rejected claim, decision 1).
ALTER TABLE audit_log DROP CONSTRAINT audit_log_actor_user_id_fkey;

-- distribution_events: no UPDATE, no DELETE, no cascade from the delivery.
ALTER TABLE distribution_events DROP CONSTRAINT distribution_events_distribution_id_fkey;
ALTER TABLE distribution_events ADD CONSTRAINT distribution_events_distribution_id_fkey FOREIGN KEY (distribution_id) REFERENCES distributions(id);
CREATE TRIGGER distribution_events_append_only BEFORE UPDATE OR DELETE ON distribution_events FOR EACH ROW EXECUTE FUNCTION append_only();
CREATE TRIGGER distribution_events_no_truncate BEFORE TRUNCATE ON distribution_events FOR EACH STATEMENT EXECUTE FUNCTION append_only();
CREATE TRIGGER item_history_append_only BEFORE UPDATE OR DELETE ON item_history FOR EACH ROW EXECUTE FUNCTION append_only();

-- Every change of a promise (DB-3).
CREATE TABLE pledge_events (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pledge_id  uuid NOT NULL REFERENCES pledges(id),
  action     text NOT NULL CHECK (action IN ('created','published','edited','withdrawn','fulfilled','reopened','expired')),
  by_user_id uuid,
  by_label   text NOT NULL CHECK (length(by_label) <= 200),
  changes    jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(changes) = 'array'),
  at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pledge_events_pledge_idx ON pledge_events (pledge_id, at);
CREATE TRIGGER pledge_events_append_only BEFORE UPDATE OR DELETE ON pledge_events FOR EACH ROW EXECUTE FUNCTION append_only();
CREATE TRIGGER pledge_events_no_truncate BEFORE TRUNCATE ON pledge_events FOR EACH STATEMENT EXECUTE FUNCTION append_only();

-- ===========================================================================
-- Joining and claiming organisations (SEC-1, SEC-6, decisions 1 and 2)
-- ===========================================================================

-- An applicant has an account (mailbox proven) but no organisation role until a coordinator approves.
ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('member','org_admin','coordinator','admin','applicant'));
ALTER TABLE users DROP CONSTRAINT users_org_required;
ALTER TABLE users ADD CONSTRAINT users_org_required CHECK (role IN ('coordinator','admin','applicant') OR org_id IS NOT NULL);
ALTER TABLE users ADD CONSTRAINT users_applicant_without_org CHECK (role <> 'applicant' OR org_id IS NULL);

-- A join application waits here until the emailed code is entered; nothing else is stored before that.
CREATE TABLE join_requests (
  id            uuid PRIMARY KEY,
  email         citext NOT NULL CHECK (length(email) <= 254),
  code_hash     text NOT NULL,
  payload       jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  password_hash text NOT NULL,
  attempts      smallint NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  expires_at    timestamptz NOT NULL,
  consumed_at   timestamptz,
  dead_at       timestamptz,
  ip            inet,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX join_requests_ip_idx ON join_requests (ip, created_at);
CREATE INDEX join_requests_created_idx ON join_requests (created_at);

-- A claim: an applicant asks to administer a new organisation ('new') or a listed one ('existing').
-- Listed organisations are never changed by the application; approval copies only accepted fields.
CREATE TABLE org_claims (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind            text NOT NULL CHECK (kind IN ('new','existing')),
  org_id          uuid NOT NULL REFERENCES organisations(id),
  user_id         uuid NOT NULL REFERENCES users(id),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved')),
  proposed        jsonb NOT NULL CHECK (jsonb_typeof(proposed) = 'object'),
  accepted_fields text[],
  decided_by      uuid REFERENCES users(id),
  decided_at      timestamptz,
  note            text CHECK (length(note) <= 1000),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX org_claims_one_pending_per_org ON org_claims (org_id) WHERE status = 'pending';
CREATE UNIQUE INDEX org_claims_one_pending_per_user ON org_claims (user_id) WHERE status = 'pending';
CREATE INDEX org_claims_status_idx ON org_claims (status, created_at);
CREATE TRIGGER org_claims_updated_at BEFORE UPDATE ON org_claims FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- The public contact address is set by the organisation; the sign-in address is never published.
ALTER TABLE organisations ADD COLUMN public_email citext CHECK (length(public_email) <= 254 AND public_email ~ '^[^@[:space:]]+@[^@[:space:]]+$');

-- ===========================================================================
-- Sign-in (SEC-4, SEC-14, SEC-28, decisions 4 and 12)
-- ===========================================================================

-- Wrong codes are counted per account across challenges.
CREATE TABLE auth_failures (
  id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_failures_user_idx ON auth_failures (user_id, at DESC);

-- Sessions end 90 days after sign-in whatever happens; the sign-in time also serves the coordinator step-up.
ALTER TABLE refresh_tokens ADD COLUMN session_expires_at timestamptz;
ALTER TABLE refresh_tokens ADD COLUMN authenticated_at timestamptz;
UPDATE refresh_tokens t
   SET session_expires_at = f.started + interval '90 days', authenticated_at = f.started
  FROM (SELECT family_id, min(created_at) AS started FROM refresh_tokens GROUP BY family_id) f
 WHERE f.family_id = t.family_id;
ALTER TABLE refresh_tokens ALTER COLUMN session_expires_at SET NOT NULL;
ALTER TABLE refresh_tokens ALTER COLUMN authenticated_at SET NOT NULL;
CREATE INDEX refresh_tokens_created_idx ON refresh_tokens (created_at);
-- Retention deletes old tokens one by one; a token that replaced another may go first.
ALTER TABLE refresh_tokens DROP CONSTRAINT refresh_tokens_replaced_by_fkey;
ALTER TABLE refresh_tokens ADD CONSTRAINT refresh_tokens_replaced_by_fkey FOREIGN KEY (replaced_by) REFERENCES refresh_tokens(id) ON DELETE SET NULL;
CREATE INDEX auth_challenges_user_open_idx ON auth_challenges (user_id) WHERE consumed_at IS NULL AND dead_at IS NULL;

-- Daily digests.
ALTER TABLE users ADD COLUMN last_digest_at timestamptz;

-- ===========================================================================
-- Evidence files (SEC-8, SEC-13, SEC-21, decisions 6 and 8)
-- ===========================================================================

ALTER TABLE uploads DROP CONSTRAINT uploads_gps_source_check;
ALTER TABLE uploads ADD CONSTRAINT uploads_gps_source_check CHECK (gps_source IN ('exif','client','device'));
ALTER TABLE uploads ADD COLUMN width integer CHECK (width > 0);
ALTER TABLE uploads ADD COLUMN height integer CHECK (height > 0);
CREATE INDEX uploads_unattached_idx ON uploads (created_at) WHERE distribution_id IS NULL AND assessment_id IS NULL;
CREATE INDEX uploads_org_created_idx ON uploads (org_id, created_at);

-- ===========================================================================
-- Pledges: expiry and reminders (DB-7, decisions 10 and 12)
-- ===========================================================================

ALTER TABLE pledges ADD COLUMN expired_at timestamptz;
ALTER TABLE pledges ADD COLUMN due_reminded_at timestamptz;
ALTER TABLE pledges ADD COLUMN overdue_reminded_at timestamptz;

-- One row per job and day: the runner records what it did (advisory locks keep it to one instance).
CREATE TABLE job_runs (
  job         text NOT NULL CHECK (length(job) <= 60),
  day         date NOT NULL,
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  result      jsonb,
  error       text,
  PRIMARY KEY (job, day)
);

-- ===========================================================================
-- Integrity (DB-9, DB-10, DB-13, DB-16, DB-19, DB-8)
-- ===========================================================================

-- DB-9: an item definition is approved by someone other than its last editor.
ALTER TABLE items ADD COLUMN last_edited_by uuid REFERENCES users(id);
ALTER TABLE items ADD COLUMN approved_by uuid REFERENCES users(id);
ALTER TABLE items ADD CONSTRAINT items_four_eyes CHECK (approved_by IS NULL OR last_edited_by IS NULL OR approved_by <> last_edited_by);

-- DB-13: one line per item in a delivery.
ALTER TABLE distribution_lines ADD CONSTRAINT distribution_lines_item_once UNIQUE (distribution_id, item_code);

-- DB-10: a delivery line counts only against a pledge of the same organisation, emergency, district and item.
CREATE FUNCTION distribution_line_pledge_same_cell() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.pledge_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM pledges p JOIN distributions d ON d.id = NEW.distribution_id
        WHERE p.id = NEW.pledge_id AND p.org_id = d.org_id AND p.emergency_id = d.emergency_id
          AND p.district_pcode = d.district_pcode AND p.item_code = NEW.item_code
          AND (p.place_id IS NULL OR p.place_id IS NOT DISTINCT FROM d.place_id)) THEN
    RAISE EXCEPTION 'pledge % is for another cell', NEW.pledge_id USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER distribution_lines_pledge_cell AFTER INSERT OR UPDATE ON distribution_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION distribution_line_pledge_same_cell();

-- DB-16: a record's village lies in the record's district.
ALTER TABLE places ADD CONSTRAINT places_id_district_key UNIQUE (id, district_pcode);
ALTER TABLE distributions ADD CONSTRAINT distributions_place_in_district FOREIGN KEY (place_id, district_pcode) REFERENCES places (id, district_pcode);
ALTER TABLE pledges ADD CONSTRAINT pledges_place_in_district FOREIGN KEY (place_id, district_pcode) REFERENCES places (id, district_pcode);
ALTER TABLE assessments ADD CONSTRAINT assessments_place_in_district FOREIGN KEY (place_id, district_pcode) REFERENCES places (id, district_pcode);
ALTER TABLE place_figures ADD CONSTRAINT place_figures_assessment_fkey FOREIGN KEY (assessment_id) REFERENCES assessments(id);
CREATE UNIQUE INDEX emergencies_usgs_id_key ON emergencies (usgs_id) WHERE usgs_id IS NOT NULL;
CREATE UNIQUE INDEX emergencies_glide_key ON emergencies (glide) WHERE glide IS NOT NULL;
-- One open assessment request per emergency, organisation, district and village (also checked in code under a lock).
CREATE UNIQUE INDEX assessment_requests_one_open ON assessment_requests
  (emergency_id, org_id, district_pcode, COALESCE(place_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE status = 'open';

-- DB-19: references keep working past 999,999.
ALTER TABLE distributions DROP CONSTRAINT distributions_reference_check;
ALTER TABLE distributions ADD CONSTRAINT distributions_reference_check CHECK (reference ~ '^RL-[0-9]{2}-[0-9]{6,9}$');
ALTER TABLE pledges DROP CONSTRAINT pledges_reference_check;
ALTER TABLE pledges ADD CONSTRAINT pledges_reference_check CHECK (reference ~ '^PL-[0-9]{2}-[0-9]{6,9}$');
CREATE OR REPLACE FUNCTION set_pledge_reference() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  IF NEW.reference IS NULL THEN
    n := nextval('pledge_ref_seq');
    NEW.reference := 'PL-' || to_char(NEW.created_at AT TIME ZONE 'Asia/Kabul', 'YY') || '-' || lpad(n::text, GREATEST(6, length(n::text)), '0');
  END IF;
  RETURN NEW;
END $$;

-- DB-5: re-drawn districts take their old district's household size, applied to their own population.
ALTER TABLE districts DROP CONSTRAINT districts_households_basis_check;
ALTER TABLE districts ADD CONSTRAINT districts_households_basis_check
  CHECK (households_basis IN ('old_district', 'apportioned_from_old_district', 'old_district_household_size'));

-- DB-8: FTS corrections are negative amounts; keep them instead of storing 0.
ALTER TABLE funding_flows DROP CONSTRAINT funding_flows_amount_usd_check;

-- ===========================================================================
-- Indexes (DB-17, DB-18)
-- ===========================================================================

CREATE INDEX distributions_emergency_updated_idx ON distributions (emergency_id, updated_at DESC);
CREATE INDEX pledges_emergency_updated_idx ON pledges (emergency_id, updated_at DESC);
CREATE INDEX pledges_place_idx ON pledges (place_id) WHERE place_id IS NOT NULL;
CREATE INDEX pledges_open_expected_idx ON pledges (expected_by) WHERE status = 'open' AND expected_by IS NOT NULL;
CREATE INDEX assessments_place_idx ON assessments (place_id) WHERE place_id IS NOT NULL;
CREATE INDEX place_figures_place_idx ON place_figures (place_id);
CREATE INDEX places_merged_into_idx ON places (merged_into_id) WHERE merged_into_id IS NOT NULL;
CREATE INDEX distribution_corrections_dist_idx ON distribution_corrections (distribution_id);
CREATE INDEX incidents_province_idx ON incidents (province_pcode, incident_date DESC, id DESC);
CREATE INDEX distribution_events_verified_idx ON distribution_events (at DESC, id DESC) WHERE action = 'verified';
DROP INDEX distributions_cell_idx;

-- Registry duplicates: the normalised name is stored and indexed for trigram joins.
ALTER TABLE organisations ADD COLUMN norm_name text GENERATED ALWAYS AS (
  btrim(regexp_replace(replace(lower(name), '&', ' and '), '[^a-z0-9]+', ' ', 'g'))) STORED;
CREATE INDEX organisations_norm_name_trgm ON organisations USING gin (norm_name gin_trgm_ops);

-- ===========================================================================
-- Who withdrew a promise and who merged a village (contract issues A-11, A-12)
-- ===========================================================================

ALTER TABLE pledges ADD COLUMN withdrawn_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE places ADD COLUMN merged_at timestamptz;
ALTER TABLE places ADD COLUMN merged_by uuid REFERENCES users(id) ON DELETE SET NULL;
CREATE FUNCTION places_track_merge() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.merged_into_id IS DISTINCT FROM OLD.merged_into_id THEN
    NEW.merged_at := CASE WHEN NEW.merged_into_id IS NULL THEN NULL ELSE now() END;
    IF NEW.merged_into_id IS NULL THEN
      NEW.merged_by := NULL;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER places_track_merge BEFORE UPDATE OF merged_into_id ON places FOR EACH ROW EXECUTE FUNCTION places_track_merge();
-- Earlier merges: the last change of the row is the best known time.
UPDATE places SET merged_at = updated_at WHERE merged_into_id IS NOT NULL AND merged_at IS NULL;

-- ===========================================================================
-- Existing join applications become claims (decision 1)
-- An account of a pending organisation, or one that took over a listed
-- organisation through the old join, keeps no organisation role: the first
-- administrator of each such organisation becomes an applicant with a pending
-- claim, and any other account there is disabled.
-- ===========================================================================

WITH ranked AS (
  SELECT u.id AS user_id, o.id AS org_id, o.status AS org_status,
         row_number() OVER (PARTITION BY o.id ORDER BY (u.role = 'org_admin') DESC, (u.status = 'active') DESC, u.created_at, u.id) AS rn
    FROM users u JOIN organisations o ON o.id = u.org_id
   WHERE o.status IN ('pending', 'listed') AND o.merged_into_id IS NULL AND u.role IN ('org_admin', 'member')
), claimed AS (
  INSERT INTO org_claims (kind, org_id, user_id, proposed, created_at)
  SELECT CASE WHEN r.org_status = 'pending' THEN 'new' ELSE 'existing' END, o.id, u.id,
         jsonb_build_object('name', o.name, 'acronym', o.acronym, 'type', o.type, 'registrationNo', o.registration_no,
                            'website', o.website, 'contactName', COALESCE(o.contact_name, u.name),
                            'provinces', to_jsonb(o.provinces), 'networks', to_jsonb(o.networks), 'clusters', to_jsonb(o.clusters),
                            'publicEmail', NULL),
         u.created_at
    FROM ranked r JOIN organisations o ON o.id = r.org_id JOIN users u ON u.id = r.user_id
   WHERE r.rn = 1
  RETURNING user_id
)
UPDATE users u SET role = 'applicant', org_id = NULL FROM claimed c WHERE u.id = c.user_id;
UPDATE users SET status = 'disabled'
 WHERE role IN ('org_admin', 'member') AND status = 'active'
   AND org_id IN (SELECT id FROM organisations WHERE status IN ('pending', 'listed'));
-- The old join copied the sign-in address into the public contact field. A sign-in address is never public.
UPDATE organisations o SET contact_email = NULL
 WHERE o.contact_email IS NOT NULL AND EXISTS (SELECT 1 FROM users u WHERE lower(u.email::text) = lower(o.contact_email::text));

-- ===========================================================================
-- Phone-app review, digests and account deletion (2026-11-20)
-- ===========================================================================

-- DB-23: the stored answer of a committed bulk file (rows created, skipped and failed).
ALTER TABLE bulk_uploads ADD COLUMN result jsonb;

-- Daily digests: the notification setting a notification belongs to (decision 12).
ALTER TABLE notifications ADD COLUMN setting text CHECK (setting IS NULL OR length(setting) <= 40);
CREATE INDEX notifications_unread_idx ON notifications (user_id, at) WHERE read_at IS NULL;

-- AND-R-2: a refresh token used again within 60 seconds of its rotation gets the same new pair.
-- The pair is sealed with a key derived from the old token, which the server never stores.
ALTER TABLE refresh_tokens ADD COLUMN successor_sealed bytea;

-- AND-R-9: evidence added to an entry after it was recorded.
ALTER TABLE distribution_events DROP CONSTRAINT distribution_events_action_check;
ALTER TABLE distribution_events ADD CONSTRAINT distribution_events_action_check CHECK (action IN (
  'submitted','edited','verified','flagged','rejected','level_changed','withdrawn','sent_for_approval','approved',
  'correction_proposed','correction_accepted','correction_declined','replied','asked','evidence_added'));

-- AND-R-10: keys of retried writes (corrections, replies, edits). A retry finds its key and returns the record.
CREATE TABLE idempotency_keys (
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key          text NOT NULL CHECK (length(key) BETWEEN 8 AND 200),
  scope        text NOT NULL CHECK (length(scope) <= 120),
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);
CREATE INDEX idempotency_keys_created_idx ON idempotency_keys (created_at);

-- Account deletion (app stores): a member asks; an administrator completes it. The account is
-- anonymised, never deleted, so the organisation's ledger records keep their author row.
ALTER TABLE users ADD COLUMN deleted_at timestamptz;
CREATE TABLE deletion_requests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id),
  reason       text CHECK (length(reason) <= 1000),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  completed_by uuid REFERENCES users(id),
  CHECK ((status = 'completed') = (completed_at IS NOT NULL))
);
CREATE UNIQUE INDEX deletion_requests_one_pending ON deletion_requests (user_id) WHERE status = 'pending';

-- ===========================================================================
-- The application role (decision 9, DB-4, DB-1)
-- The API connects as relief_ledger_app; migrations and seeds run as the owner.
-- The role's password is set by `pnpm migrate` from DATABASE_URL (never stored here).
-- ===========================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'relief_ledger_app') THEN
    CREATE ROLE relief_ledger_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
  IF (SELECT rolsuper OR rolcreaterole FROM pg_roles WHERE rolname = current_user) THEN
    -- A write transaction cannot outlive the 60-second overlap of sync watermarks (DB-1).
    IF current_setting('server_version_num')::int >= 170000 THEN
      EXECUTE 'ALTER ROLE relief_ledger_app SET transaction_timeout = ''30s''';
    END IF;
    ALTER ROLE relief_ledger_app SET idle_in_transaction_session_timeout = '15s';
    ALTER ROLE relief_ledger_app SET statement_timeout = '30s';
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO relief_ledger_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO relief_ledger_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO relief_ledger_app;
REVOKE UPDATE, DELETE, TRUNCATE ON audit_log, distribution_events, pledge_events, item_history FROM relief_ledger_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON schema_migrations FROM relief_ledger_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO relief_ledger_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO relief_ledger_app;
