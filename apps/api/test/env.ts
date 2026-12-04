// Runs before every e2e test file: the API under test talks to the test database only.
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = process.env.LOG_LEVEL_TEST ?? 'silent';
process.env.RATE_LIMIT_AUTH_PER_MIN = process.env.RATE_LIMIT_AUTH_PER_MIN_TEST ?? '1000';
process.env.RATE_LIMIT_AUTH_IP_PER_MIN = process.env.RATE_LIMIT_AUTH_IP_PER_MIN_TEST ?? '100000';
process.env.RATE_LIMIT_DEFAULT_PER_MIN = process.env.RATE_LIMIT_DEFAULT_PER_MIN_TEST ?? '100000';
process.env.RATE_LIMIT_WEB_PER_MIN = '50000';
// Mails stay in memory; tests read sign-in codes from Mailer.outbox (codes are never in responses outside development).
process.env.MAIL_MODE = 'memory';
process.env.AUTH_EXPOSE_DEV_CODES = 'false';
// The demo clock: the seeded emergency reads as it did on 12 September 2025 (decision 10).
process.env.DEMO_AS_OF = '2025-09-12';
// Jobs are called directly by the tests, never on a timer.
process.env.JOBS_ENABLED = 'false';
// The source refresh is called directly by the tests with canned publisher replies, never on a timer.
process.env.REFRESH_MODE = 'off';
// A fixed secret for the scheduler route tests (test only).
process.env.CRON_SECRET = 'e2e-cron-secret-0123456789abcdefghijklmnopqrstuv';
// A fixed secret for the BFF address-forwarding tests (test only).
process.env.TRUSTED_PROXY_SECRET = 'e2e-trusted-proxy-secret-0123456789abcdefghijklmnop';
// Files written by the tests (uploads, dev e-mails) stay apart from the dev storage.
process.env.STORAGE_DIR = './storage/e2e';
// Sign in with Google: the client id test ID tokens are issued to (keys are local, see google-auth.e2e-spec.ts).
process.env.GOOGLE_CLIENT_ID = 'e2e-client.apps.googleusercontent.com';
