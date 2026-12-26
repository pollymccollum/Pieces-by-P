-- ============================================================
-- PIECES BY P  |  Photo storage
-- Run once per Supabase project, after schema.sql and rls.sql
-- (it uses private.is_owner() from rls.sql). Safe to re-run.
-- Creates the bucket product photos are uploaded into from the
-- admin, and locks writes to the owner.
--
-- The bucket is PUBLIC for reading: storefront photos need to load
-- for anonymous shoppers. A public bucket serves every file at its
-- /object/public/ URL without consulting any policy, so the storefront
-- needs no SELECT policy at all. The one below is owner-only; it lets
-- the admin delete photos (Storage checks SELECT before a delete)
-- without letting the public list every file in the bucket.
--
-- Only photos, 10 MB at most, matching the checks in
-- app/admin/actions.ts. SVG is refused: it can carry script, and the
-- site never needs one.
-- ============================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'product-photos', 'product-photos', true,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']
)
on conflict (id) do update set
  public             = true,
  file_size_limit    = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Earlier versions let anyone list the bucket. Removed; see above.
drop policy if exists "public view photos" on storage.objects;

drop policy if exists "owner view photos" on storage.objects;
create policy "owner view photos"
  on storage.objects for select to authenticated
  using (bucket_id = 'product-photos' and (select private.is_owner()));

-- Only the owner can add, change, or remove them.
drop policy if exists "owner upload photos" on storage.objects;
create policy "owner upload photos"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'product-photos' and (select private.is_owner()));

drop policy if exists "owner update photos" on storage.objects;
create policy "owner update photos"
  on storage.objects for update to authenticated
  using (bucket_id = 'product-photos' and (select private.is_owner()))
  with check (bucket_id = 'product-photos' and (select private.is_owner()));

drop policy if exists "owner delete photos" on storage.objects;
create policy "owner delete photos"
  on storage.objects for delete to authenticated
  using (bucket_id = 'product-photos' and (select private.is_owner()));
