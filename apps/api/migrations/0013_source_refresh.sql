-- 0013: automatic source refresh and date browsing.
--
-- source_refresh holds one row per external source the service re-reads on a
-- schedule: when it last asked the publisher, whether that worked, when the
-- stored rows last changed and the publisher's own "last modified" stamp.
-- What the data covers (first and last date, row count) is not stored here;
-- it is read from the data tables when asked.

CREATE TABLE source_refresh (
  source             text PRIMARY KEY CHECK (length(source) <= 80),
  last_checked_at    timestamptz,                       -- last time we asked the publisher, success or not
  last_ok_at         timestamptz,                       -- last time asking succeeded
  last_changed_at    timestamptz,                       -- last time a check changed stored rows
  source_modified_at timestamptz,                       -- the publisher's own last-modified stamp, where given
  status             text NOT NULL DEFAULT 'never' CHECK (status IN ('never', 'ok', 'error')),
  error              text CHECK (length(error) <= 500), -- last failure, for operators; never sent to clients
  detail             jsonb NOT NULL DEFAULT '{}',       -- what the last successful check did
  claimed_until      timestamptz,                       -- one instance refreshes a source at a time
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER source_refresh_updated_at BEFORE UPDATE ON source_refresh FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Browsing incidents and funding by day, month or year.
CREATE INDEX incidents_date_idx ON incidents (incident_date DESC, id DESC);
CREATE INDEX funding_flows_date_idx ON funding_flows (date DESC);
