-- 0007: sign in and join with Google, and a new code for a join application (2026-11-21).
-- Additive: new columns, a new index and new checks; two password columns become nullable.
-- Recorded in docs/API_CONTRACT.md "Changes during build" (2026-11-21).
--
-- Rollback (forward-only in practice). Accounts made with Google have no password, so the NOT NULL
-- on users.password_hash can come back only after each of them has set one ("Forgot password") or
-- been removed. Then, as the owner role:
--   ALTER TABLE refresh_tokens DROP COLUMN auth_method;
--   DELETE FROM join_requests WHERE google_sub IS NOT NULL;
--   ALTER TABLE join_requests DROP CONSTRAINT join_requests_password_or_google, DROP COLUMN google_sub,
--     DROP COLUMN last_sent_at, DROP COLUMN resends, ALTER COLUMN password_hash SET NOT NULL;
--   ALTER TABLE users DROP CONSTRAINT users_can_sign_in, DROP COLUMN google_sub, ALTER COLUMN password_hash SET NOT NULL;

-- ===========================================================================
-- Accounts
-- ===========================================================================

-- An account made with Google has no password until its owner sets one with "Forgot password".
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;

-- The Google account (the ID token's `sub`) linked on the first Google sign-in. Later Google
-- sign-ins to this account must carry the same `sub`. One Google account per ReliefLedger account.
ALTER TABLE users ADD COLUMN google_sub text CHECK (length(google_sub) BETWEEN 1 AND 255);
CREATE UNIQUE INDEX users_google_sub_key ON users (google_sub);

-- Every account that can sign in has a password or a linked Google account.
ALTER TABLE users ADD CONSTRAINT users_can_sign_in CHECK (password_hash IS NOT NULL OR google_sub IS NOT NULL OR status = 'disabled');

-- ===========================================================================
-- Join applications (decision 2)
-- ===========================================================================

-- A new code for an application (POST /auth/join/resend): when the last one was sent, and how often.
ALTER TABLE join_requests ADD COLUMN resends smallint NOT NULL DEFAULT 0 CHECK (resends >= 0);
ALTER TABLE join_requests ADD COLUMN last_sent_at timestamptz;
UPDATE join_requests SET last_sent_at = created_at;
ALTER TABLE join_requests ALTER COLUMN last_sent_at SET DEFAULT now(), ALTER COLUMN last_sent_at SET NOT NULL;

-- An application whose mailbox Google proved carries the Google `sub` instead of a password; it is
-- finished with POST /auth/join/google and never with a code.
ALTER TABLE join_requests ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE join_requests ADD COLUMN google_sub text CHECK (length(google_sub) BETWEEN 1 AND 255);
ALTER TABLE join_requests ADD CONSTRAINT join_requests_password_or_google CHECK ((password_hash IS NULL) <> (google_sub IS NULL));

-- ===========================================================================
-- Sessions
-- ===========================================================================

-- How the sign-in of a session was proved. Coordinator decisions need a recent sign-in with password
-- and emailed code (SEC-28); a session signed in with Google does not count for that.
ALTER TABLE refresh_tokens ADD COLUMN auth_method text NOT NULL DEFAULT 'password_code' CHECK (auth_method IN ('password_code', 'google'));
