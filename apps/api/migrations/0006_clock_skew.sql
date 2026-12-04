-- 0006: field phones with wrong clocks (2026-11-20). A device time later than the server's
-- receive time is no longer refused: recorded_at is set to the receive time (created_at),
-- the device's own value is kept in device_recorded_at, and an entry whose device was more
-- than 5 minutes ahead is flagged (clock_skew) for the verification queue.
-- Recorded in docs/API_CONTRACT.md "Changes during build" (2026-11-20).

ALTER TABLE distributions ADD COLUMN clock_skew boolean NOT NULL DEFAULT false;
ALTER TABLE distributions ADD COLUMN device_recorded_at timestamptz;

-- The device time is kept only when it was later than the stored time.
ALTER TABLE distributions ADD CONSTRAINT distributions_device_time_later
  CHECK (device_recorded_at IS NULL OR device_recorded_at > recorded_at);
-- A flagged entry always says what the device sent.
ALTER TABLE distributions ADD CONSTRAINT distributions_clock_skew_has_device_time
  CHECK (NOT clock_skew OR device_recorded_at IS NOT NULL);
