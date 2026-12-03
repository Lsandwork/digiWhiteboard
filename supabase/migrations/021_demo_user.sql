-- Investor demo account (isolated sandbox — does not affect live boards).
-- No password is stored in this file. Re-applying it does not change password_hash,
-- status, or force_password_change on an existing row. Disabling a live demo
-- account is an owner step in the database, not this migration.
INSERT INTO public.admin_users (full_name, email, password_hash, role, status, force_password_change)
VALUES (
  'Investor Demo',
  'demo@demo.com',
  'not-a-credential',
  'owner_admin',
  'active',
  false
)
ON CONFLICT (email) DO UPDATE SET
  role = EXCLUDED.role;
