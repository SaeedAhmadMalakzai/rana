-- Contract issues W-18…W-29 and I-1…I-14 (docs/CONTRACT_ISSUES.md), decided in
-- docs/API_CONTRACT.md "Changes during build" (2026-11-19). Additive only.

-- Pledge references (W-20, I-6, A-4) ------------------------------------------
-- 'PL-25-001003': two-digit year of creation in Kabul plus a sequence number.
-- Generated numbers start at 1000 so hand-picked demo references stay free.
CREATE SEQUENCE pledge_ref_seq START 1000;
ALTER TABLE pledges ADD COLUMN reference text UNIQUE CHECK (reference ~ '^PL-[0-9]{2}-[0-9]{6}$');

WITH ordered AS (
  SELECT id, created_at, row_number() OVER (ORDER BY created_at, id) AS n FROM pledges
)
UPDATE pledges p
   SET reference = 'PL-' || to_char(o.created_at AT TIME ZONE 'Asia/Kabul', 'YY') || '-' || lpad((999 + o.n)::text, 6, '0')
  FROM ordered o
 WHERE p.id = o.id;
SELECT setval('pledge_ref_seq', (SELECT 1000 + count(*) FROM pledges), false);

CREATE FUNCTION set_pledge_reference() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.reference IS NULL THEN
    NEW.reference := 'PL-' || to_char(NEW.created_at AT TIME ZONE 'Asia/Kabul', 'YY') || '-' || lpad(nextval('pledge_ref_seq')::text, 6, '0');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pledges_reference BEFORE INSERT ON pledges FOR EACH ROW EXECUTE FUNCTION set_pledge_reference();
ALTER TABLE pledges ALTER COLUMN reference SET NOT NULL;

-- Withdrawing a promise keeps a public reason (I-5, A-7) ----------------------
ALTER TABLE pledges ADD COLUMN withdrawn_reason text CHECK (length(withdrawn_reason) BETWEEN 3 AND 500);
ALTER TABLE pledges ADD COLUMN withdrawn_at timestamptz;

-- Assessment requests (I-14) ---------------------------------------------------
-- A coordinator asks an organisation for a rapid assessment of a district or village.
CREATE TABLE assessment_requests (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  emergency_id        uuid NOT NULL,
  district_pcode      text NOT NULL,
  place_id            uuid REFERENCES places(id),
  org_id              uuid NOT NULL REFERENCES organisations(id),
  note                text CHECK (length(note) <= 500),
  due_on              date,
  status              text NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','cancelled')),
  requested_by        uuid NOT NULL REFERENCES users(id),
  requested_by_name   text NOT NULL,
  requested_by_org_id uuid REFERENCES organisations(id),
  assessment_id       uuid REFERENCES assessments(id),
  done_at             timestamptz,
  cancelled_at        timestamptz,
  is_demo             boolean NOT NULL DEFAULT false,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (emergency_id, district_pcode) REFERENCES emergency_districts (emergency_id, district_pcode),
  CHECK ((status = 'done') = (assessment_id IS NOT NULL)),
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);
-- At most one open request per organisation and area: a repeated request returns the open one.
CREATE UNIQUE INDEX assessment_requests_open_uniq
  ON assessment_requests (emergency_id, org_id, district_pcode, (COALESCE(place_id, '00000000-0000-0000-0000-000000000000'::uuid)))
  WHERE status = 'open';
CREATE INDEX assessment_requests_org_idx ON assessment_requests (org_id, status, created_at DESC);
CREATE INDEX assessment_requests_emergency_idx ON assessment_requests (emergency_id, created_at DESC, id DESC);
CREATE TRIGGER assessment_requests_updated_at BEFORE UPDATE ON assessment_requests FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE assessments ADD COLUMN request_id uuid REFERENCES assessment_requests(id);

-- Assessment fields (I-1, A-5), coordinator edits (W-26) and photos (I-10) ----
ALTER TABLE assessments ADD COLUMN families_before integer CHECK (families_before >= 0);
ALTER TABLE assessments ADD COLUMN families_without_shelter integer CHECK (families_without_shelter >= 0);
ALTER TABLE assessments ADD COLUMN edited_by uuid REFERENCES users(id);
ALTER TABLE assessments ADD COLUMN edited_by_name text;
ALTER TABLE assessments ADD COLUMN edited_at timestamptz;
ALTER TABLE assessments ADD COLUMN edits jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(edits) = 'array');

ALTER TABLE uploads ADD COLUMN assessment_id uuid REFERENCES assessments(id) ON DELETE SET NULL;
ALTER TABLE uploads ADD CONSTRAINT uploads_one_owner CHECK (distribution_id IS NULL OR assessment_id IS NULL);
CREATE INDEX uploads_assessment_idx ON uploads (assessment_id);

-- Invitation resend and age (W-23) --------------------------------------------
ALTER TABLE org_invitations ADD COLUMN last_sent_at timestamptz;
UPDATE org_invitations SET last_sent_at = created_at;
ALTER TABLE org_invitations ALTER COLUMN last_sent_at SET NOT NULL;
ALTER TABLE org_invitations ALTER COLUMN last_sent_at SET DEFAULT now();
ALTER TABLE org_invitations ADD COLUMN resends smallint NOT NULL DEFAULT 0 CHECK (resends BETWEEN 0 AND 5);
