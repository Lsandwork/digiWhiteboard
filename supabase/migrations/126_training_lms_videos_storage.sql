-- Private Supabase Storage for Staff Training LMS video modules (not photo-uploads).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'training-lms-videos',
  'training-lms-videos',
  false,
  262144000,
  array['video/mp4', 'video/webm', 'video/quicktime', 'image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do update set
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types,
  public = false;