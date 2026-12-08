-- migrations/20261208_add_users_token_version.sql
-- Token revocation epoch. Auth tokens carry `ver`; resolveLiveAuthUser rejects
-- a token whose `ver` no longer matches users.token_version.
-- Password change and logout increment this value, invalidating every token
-- issued before that point (including legacy tokens without `ver`, read as 0).
--
-- Apply before deploying the matching Pages Functions:
--   npx wrangler d1 execute textileops-db --remote --file=migrations/20261208_add_users_token_version.sql

ALTER TABLE users ADD COLUMN token_version INTEGER DEFAULT 0;
