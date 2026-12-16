-- migrations/20261216_logout_revocation_epoch.sql
-- Per-token logout revocation cutoff (millisecond issued-at epoch).
-- Logout records the caller token's `iat` here instead of bumping the global
-- token_version, so a late fire-and-forget logout from an old session cannot
-- revoke a newer login token minted after that old token was issued.
--
-- Apply before deploying the matching Pages Functions:
--   npx wrangler d1 execute textileops-db --remote --file=migrations/20261216_logout_revocation_epoch.sql

ALTER TABLE users ADD COLUMN tokens_revoked_before INTEGER DEFAULT 0;
