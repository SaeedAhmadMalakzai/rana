-- Stored GDACS alerts for Afghanistan (data/06_hazards/historical_events/gdacs), used by
-- GET /v1/hazard-feed/suggestions next to the stored USGS catalogue. Additive only.

CREATE TABLE gdacs_events (
  id          text PRIMARY KEY CHECK (length(id) <= 40),   -- '<eventtype>-<eventid>'
  event_type  text NOT NULL CHECK (length(event_type) <= 8),
  name        text NOT NULL CHECK (length(name) <= 300),
  glide       text CHECK (length(glide) <= 40),
  alert_level text CHECK (length(alert_level) <= 20),
  from_date   timestamptz NOT NULL,
  to_date     timestamptz,
  lon         double precision NOT NULL CHECK (lon BETWEEN -180 AND 180),
  lat         double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  severity    text CHECK (length(severity) <= 300),
  url         text CHECK (length(url) <= 500)
);
CREATE INDEX gdacs_events_from_idx ON gdacs_events (from_date DESC);
