-- NOT APPROVED. Do not run until the owner accepts docs/demo-account-release-procedure.md.
-- This statement is not a migration and is not applied by this pull request.
-- It disables only the listed @demo.com accounts. It does not change password hashes,
-- does not delete rows, and does not match any other staff email.

update public.admin_users
set status = 'disabled',
    updated_at = now()
where lower(email) in (
  'demo@demo.com',
  'demo-super@demo.com',
  'demo-admin@demo.com',
  'demo-management@demo.com',
  'demo-teamlead@demo.com',
  'demo-frontdesk@demo.com',
  'demo-groomer@demo.com',
  'demo-trainer@demo.com',
  'demo-handler@demo.com'
)
  and lower(email) like '%@demo.com';
