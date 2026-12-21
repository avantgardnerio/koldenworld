-- Invite only: anyone can sign in with Google and is saved, but waits ("awaiting invite": no CloudFront cookies, so
-- no cells) until let in by hand, as admin:
--   UPDATE users SET approved_at = now() WHERE email = '...';
-- and shut out again (within the hour) by setting it back to NULL. Everyone already here waits too.

ALTER TABLE users ADD COLUMN approved_at timestamptz;
