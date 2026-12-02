-- Per-role investor demo accounts. No password is stored in this file.
-- Re-applying it does not change password_hash, status, or force_password_change
-- on existing rows. Disabling live demo accounts is an owner step in the database.
ALTER TABLE public.admin_users DROP CONSTRAINT IF EXISTS admin_users_role_check;
ALTER TABLE public.admin_users ADD CONSTRAINT admin_users_role_check
  CHECK (role IN (
    'owner_admin',
    'manager_admin',
    'assistant_manager',
    'front_desk_coordinator',
    'team_leader',
    'groomer',
    'trainer',
    'daycare',
    'viewer'
  ));

INSERT INTO public.admin_users (full_name, email, password_hash, role, status, force_password_change)
VALUES
  ('Investor Demo', 'demo@demo.com', 'not-a-credential', 'owner_admin', 'active', false),
  ('Super Admin Demo', 'demo-super@demo.com', 'not-a-credential', 'owner_admin', 'active', false),
  ('Admin Demo', 'demo-admin@demo.com', 'not-a-credential', 'manager_admin', 'active', false),
  ('Assistant Manager Demo', 'demo-management@demo.com', 'not-a-credential', 'assistant_manager', 'active', false),
  ('Team Lead Demo', 'demo-teamlead@demo.com', 'not-a-credential', 'team_leader', 'active', false),
  ('Front Desk Demo', 'demo-frontdesk@demo.com', 'not-a-credential', 'front_desk_coordinator', 'active', false),
  ('Groomer Demo', 'demo-groomer@demo.com', 'not-a-credential', 'groomer', 'active', false),
  ('Trainer Demo', 'demo-trainer@demo.com', 'not-a-credential', 'trainer', 'active', false),
  ('Dog Handler Demo', 'demo-handler@demo.com', 'not-a-credential', 'daycare', 'active', false)
ON CONFLICT (email) DO UPDATE SET
  full_name = EXCLUDED.full_name,
  role = EXCLUDED.role;
