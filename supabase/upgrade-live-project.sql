-- ============================================================
-- PIECES BY P  |  SECURITY UPGRADE FOR A PROJECT THAT IS ALREADY LIVE
--
-- GENERATED FILE - do not edit by hand.
-- Regenerate with:  npm run build:setup-sql
--
-- What it does: only the owner's account (not any signed-in account)
-- can read orders and messages or change anything; nobody but the
-- server can create orders or messages; the photo bucket only takes
-- photos and can't be listed by the public.
--
-- BEFORE YOU RUN IT, in this order:
--   1. The live site is running code that saves orders and messages
--      with the service-role key (commit 2d9fa2b or later). Otherwise
--      checkout and the contact form stop working.
--   2. Run set-owner.sql with Polly's login email. If you skip it,
--      this file stops at the first step and changes nothing.
--
-- It contains, in order:
--   1. rls.sql
--   2. storage.sql
--   3. add-stock.sql
--   4. add-messages.sql
--   5. add-order-delete.sql
--   6. lock-public-inserts.sql
--
-- Every file in it is safe to re-run. Afterwards run verify-rls.sql;
-- every row should say PASS.
-- ============================================================


-- ==========================================================
-- [1/6]  rls.sql
-- ==========================================================

-- ============================================================
-- PIECES BY P  |  Row Level Security
-- Run this AFTER schema.sql, on every Supabase project (dev and,
-- at launch, Polly's real one). Safe to re-run.
--
-- What it enforces:
--   * anyone can read site content and ACTIVE products/photos
--   * nobody but the server (service-role key) and the owner can
--     create orders; the public can't write any table at all
--   * only the owner can edit anything or read orders
--
-- WHO "THE OWNER" IS
-- Not "anyone signed in". Supabase lets strangers create accounts
-- unless sign-ups are switched off, and a policy that only checks
-- auth.role() = 'authenticated' would hand any such account every
-- order, every message, and the prices. So every owner policy calls
-- private.is_owner(), which is true only when the signed-in email is
-- the one stored in private.owner. Set that with set-owner.sql once
-- Polly's account exists. Until it is set, nobody is the owner and
-- the admin can't change anything (it fails closed).
--
-- Other files (storage.sql, add-messages.sql, add-order-delete.sql,
-- lock-public-inserts.sql, add-stock.sql) use the same function, so
-- this file must run before them.
-- ============================================================

-- ---- refuse to lock out an existing owner ----
-- On a project that already has accounts, switching to is_owner()
-- before the owner's email is stored would leave Polly unable to see
-- her orders. Stop here instead, before anything changes. A brand new
-- project has no accounts yet, so setup carries on.
create schema if not exists private;
create table if not exists private.owner (
  only_one boolean primary key default true check (only_one),  -- one row, ever
  email    text not null check (email = lower(btrim(email)) and email like '%_@_%')
);

do $$
begin
  if exists (select 1 from auth.users) and not exists (select 1 from private.owner) then
    raise exception using
      message = 'No owner email is stored yet, so this would lock Polly out of the admin.',
      hint    = 'Run supabase/set-owner.sql with her login email first, then run this again.';
  end if;
end;
$$;

-- ---- the owner check ----
-- In the "private" schema, which the Data API doesn't expose, so the
-- owner table can't be read or written from a browser and the
-- function can't be called as an RPC. SECURITY DEFINER lets it read
-- private.owner without granting anyone access to the table itself.
revoke all on schema private from public;
grant usage on schema private to anon, authenticated, service_role;
revoke all on all tables in schema private from public, anon, authenticated;

create or replace function private.is_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from private.owner o
     where o.email = lower(btrim(coalesce(auth.jwt() ->> 'email', '')))
  );
$$;

revoke all on function private.is_owner() from public;
grant execute on function private.is_owner() to anon, authenticated, service_role;

alter table site_settings  enable row level security;
alter table products       enable row level security;
alter table product_images enable row level security;
alter table orders         enable row level security;
alter table order_items    enable row level security;

-- ---- public (anon key, used by the storefront) ----
drop policy if exists "public read settings" on site_settings;
create policy "public read settings" on site_settings  for select using (true);
drop policy if exists "public read products" on products;
create policy "public read products" on products       for select using (active = true);
drop policy if exists "public read images" on product_images;
create policy "public read images"   on product_images for select using (true);

-- No public INSERT on orders or order_items. Checkout saves them on the
-- server with the service-role key, which ignores RLS. Earlier versions of
-- this file created open insert policies here; the drops remove them if
-- they exist, so re-running this file can never reopen that write path.
drop policy if exists "public place order"     on orders;
drop policy if exists "public add order items" on order_items;

-- ---- owner (signed in at /admin, and private.is_owner() agrees) ----
-- "to authenticated" keeps the storefront's anonymous requests from ever
-- evaluating these. "(select ...)" lets Postgres check once per query
-- rather than once per row.
drop policy if exists "owner all settings" on site_settings;
create policy "owner all settings" on site_settings for all to authenticated
  using ((select private.is_owner())) with check ((select private.is_owner()));

drop policy if exists "owner all products" on products;
create policy "owner all products" on products for all to authenticated
  using ((select private.is_owner())) with check ((select private.is_owner()));

drop policy if exists "owner all images" on product_images;
create policy "owner all images" on product_images for all to authenticated
  using ((select private.is_owner())) with check ((select private.is_owner()));

drop policy if exists "owner read orders" on orders;
create policy "owner read orders" on orders for select to authenticated
  using ((select private.is_owner()));

drop policy if exists "owner update orders" on orders;
create policy "owner update orders" on orders for update to authenticated
  using ((select private.is_owner())) with check ((select private.is_owner()));

drop policy if exists "owner read items" on order_items;
create policy "owner read items" on order_items for select to authenticated
  using ((select private.is_owner()));

-- The admin's "New order" form (createManualOrder) saves as the signed-in
-- owner, not with the service-role key, so it needs these. They live here
-- as well as in lock-public-inserts.sql so a project set up from this file
-- alone can still take a pop-up order.
drop policy if exists "owner insert orders" on orders;
create policy "owner insert orders" on orders for insert to authenticated
  with check ((select private.is_owner()));

drop policy if exists "owner insert items" on order_items;
create policy "owner insert items" on order_items for insert to authenticated
  with check ((select private.is_owner()));


-- ==========================================================
-- [2/6]  storage.sql
-- ==========================================================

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


-- ==========================================================
-- [3/6]  add-stock.sql
-- ==========================================================

-- ============================================================
-- PIECES BY P  |  Stock tracking
--
-- REQUIRED ON EVERY PROJECT, INCLUDING BRAND NEW ONES.
-- The name reads like a patch, but it isn't optional: schema.sql creates the
-- stock COLUMN, while the reserve_stock()/release_stock() FUNCTIONS below
-- exist only here — and checkout calls them. Skip this file and placing an
-- order fails.
--
-- Run once, after rls.sql (it uses private.is_owner()). Safe to re-run.
--
-- products.stock:
--   null = made to order, unlimited. This is the DEFAULT, because most
--          handmade pieces aren't limited runs.
--   0    = sold out
--   N    = N left
--
-- Stock is reserved the moment an order is placed (before a Venmo payment
-- arrives), so a piece already spoken for can't be sold twice. If a customer
-- never pays, Polly puts the number back in the admin.
--
-- WHY THESE ARE DATABASE FUNCTIONS:
--   1. Anonymous shoppers have no UPDATE permission on products (correct —
--      otherwise they could edit prices). SECURITY DEFINER lets this one
--      controlled operation through without opening the table up.
--   2. "check then update" from the app has a race: two shoppers can both
--      read "1 left" and both buy it. The UPDATE ... WHERE stock >= qty here
--      is a single atomic statement, so exactly one of them wins.
-- ============================================================

alter table products
  add column if not exists stock integer;

alter table products
  drop constraint if exists products_stock_nonnegative;
alter table products
  add constraint products_stock_nonnegative check (stock is null or stock >= 0);

-- ------------------------------------------------------------
-- reserve_stock(items)
-- items: [{"product_id": "<uuid>", "qty": 2}, ...]
-- Raises OUT_OF_STOCK:<product_id> if any line can't be filled, which rolls
-- back every decrement in this call — no partial reservations.
-- ------------------------------------------------------------
create or replace function reserve_stock(items jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  item      jsonb;
  pid       uuid;
  want      integer;
  changed   integer;
  untracked boolean;
begin
  -- Granted to 'authenticated' for the owner's admin, but a signed-in
  -- account that isn't hers must not be able to mark the shop sold out.
  -- Written as "refuse a signed-in non-owner" rather than "allow only the
  -- server", so checkout (service role) can never be caught by it; anon
  -- has no EXECUTE at all.
  if auth.role() = 'authenticated' and not private.is_owner() then
    raise exception 'NOT_ALLOWED';
  end if;

  for item in select * from jsonb_array_elements(items) loop
    pid  := (item->>'product_id')::uuid;
    want := (item->>'qty')::integer;

    if want is null or want < 1 then
      raise exception 'BAD_QUANTITY:%', pid;
    end if;

    -- Atomic: only succeeds if there is still enough left.
    update products
       set stock = stock - want
     where id = pid
       and stock is not null
       and stock >= want;

    get diagnostics changed = row_count;

    if changed = 0 then
      -- No row updated. Either the piece is untracked (fine, nothing to
      -- reserve) or there genuinely isn't enough left (fail the order).
      select (stock is null) into untracked from products where id = pid;

      if untracked is null then
        raise exception 'NO_SUCH_PRODUCT:%', pid;
      elsif not untracked then
        raise exception 'OUT_OF_STOCK:%', pid;
      end if;
    end if;
  end loop;
end;
$$;

-- ------------------------------------------------------------
-- release_stock(items)
-- Compensating action: puts stock back if the order fails to save after
-- it was reserved. Untracked pieces (stock is null) are left alone.
-- ------------------------------------------------------------
create or replace function release_stock(items jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  item jsonb;
begin
  -- Granted to 'authenticated' for the owner's admin, but a signed-in
  -- account that isn't hers must not be able to mark the shop sold out.
  -- Written as "refuse a signed-in non-owner" rather than "allow only the
  -- server", so checkout (service role) can never be caught by it; anon
  -- has no EXECUTE at all.
  if auth.role() = 'authenticated' and not private.is_owner() then
    raise exception 'NOT_ALLOWED';
  end if;

  for item in select * from jsonb_array_elements(items) loop
    -- A quantity under 1 would take stock away, or do nothing; skip it.
    if coalesce((item->>'qty')::integer, 0) < 1 then
      continue;
    end if;
    update products
       set stock = stock + (item->>'qty')::integer
     where id = (item->>'product_id')::uuid
       and stock is not null;
  end loop;
end;
$$;

-- Deliberately NOT granted to anon.
--
-- These are SECURITY DEFINER, so whoever may execute them can change stock
-- on any product. Product ids appear in the page source and the publishable
-- key is public by design, so granting anon would let any visitor call
--   POST /rest/v1/rpc/reserve_stock  {"items":[{"product_id":"...","qty":999}]}
-- and mark the whole shop sold out.
--
-- Checkout still works: it runs server-side and calls these with the
-- service-role key, which never reaches a browser. The owner's admin calls
-- them as 'authenticated', and each function checks private.is_owner()
-- so no other signed-in account can.
revoke all on function reserve_stock(jsonb) from public, anon;
revoke all on function release_stock(jsonb) from public, anon;
grant execute on function reserve_stock(jsonb) to authenticated, service_role;
grant execute on function release_stock(jsonb) to authenticated, service_role;


-- ==========================================================
-- [4/6]  add-messages.sql
-- ==========================================================

-- ============================================================
-- PIECES BY P  |  Contact form messages
-- Run once per project, after schema.sql. Safe to re-run.
--
-- The contact form saves here rather than only emailing. Two reasons:
--   1. It works whether or not email is configured — a message can never
--      be lost because a mail provider was down or not set up yet.
--   2. Polly gets one place to see enquiries, alongside her orders.
-- An email notification is sent as well when email is configured.
-- ============================================================

create table if not exists messages (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  email       text not null,
  body        text not null,
  handled     boolean not null default false,  -- she ticks these off
  created_at  timestamptz not null default now()
);
create index if not exists messages_created_idx on messages (created_at desc);

alter table messages enable row level security;

-- Nobody but the owner can read messages. private.is_owner() comes from
-- rls.sql, which must run first. There is deliberately no
-- public INSERT policy: the contact form saves on the server with the
-- service-role key (app/actions/send-message.ts), which ignores RLS.
-- The drop below also removes the old open policy if an earlier version
-- of this file created it, so re-running this file can never reopen the
-- write path that lock-public-inserts.sql closed.
drop policy if exists "public send message" on messages;

drop policy if exists "owner read messages" on messages;
create policy "owner read messages"
  on messages for select to authenticated using ((select private.is_owner()));

drop policy if exists "owner update messages" on messages;
create policy "owner update messages"
  on messages for update to authenticated using ((select private.is_owner()));

drop policy if exists "owner delete messages" on messages;
create policy "owner delete messages"
  on messages for delete to authenticated using ((select private.is_owner()));


-- ==========================================================
-- [5/6]  add-order-delete.sql
-- ==========================================================

-- ============================================================
-- PIECES BY P  |  Let the owner delete an order
-- Run once, on every project. Safe to re-run.
--
-- rls.sql gives the owner SELECT, INSERT and UPDATE on orders, but never DELETE.
-- Without a policy, RLS doesn't raise an error — it just matches no rows,
-- so the delete "succeeds" and the order is still there. The admin now
-- checks the returned row count and says so, but the real fix is here.
--
-- order_items has ON DELETE CASCADE, and referential actions run as the
-- table owner rather than the caller, so the lines go with the order
-- without needing a policy of their own.
--
-- Deliberately owner-only. 'anon' cannot insert, read, change, or remove
-- an order. Checkout inserts with the service-role key on the server, so
-- never add an anon INSERT policy on orders to "fix" checkout: that lets
-- anyone with the public key create an order already marked paid.
-- ============================================================

drop policy if exists "owner delete orders" on orders;

create policy "owner delete orders" on orders
  for delete to authenticated using ((select private.is_owner()));

-- Verify: expect exactly one row, cmd = DELETE, roles = {authenticated},
-- qual = ( SELECT private.is_owner() AS is_owner)
select policyname, cmd, roles, qual
from pg_policies
where schemaname = 'public'
  and tablename = 'orders'
  and cmd = 'DELETE';


-- ==========================================================
-- [6/6]  lock-public-inserts.sql
-- ==========================================================

-- ============================================================
-- PIECES BY P  |  Close the public write path into orders and messages
-- Run once per project, AFTER the site code that saves orders and
-- messages with the service-role key is live. Safe to re-run.
--
-- What it fixes:
-- Earlier versions of rls.sql and add-messages.sql let anyone holding the public
-- (publishable) key INSERT straight into orders, order_items and
-- messages, with no check on what they wrote. Nothing stopped an
-- order arriving already marked payment_status = 'paid', where it
-- would show in the admin as a paid order waiting to ship.
--
-- The checkout and contact form now save on the server with the
-- service-role key, which ignores these policies, so the public
-- ones are simply removed. Nobody but the server and the signed-in
-- owner can create these rows any more.
--
-- ORDER MATTERS. If this runs while the old site code is still
-- deployed, checkout and the contact form stop working until the new
-- code is live. Deploy first, then run this.
-- ============================================================

drop policy if exists "public place order"     on orders;
drop policy if exists "public add order items" on order_items;
drop policy if exists "public send message"    on messages;

-- The admin's "New order" form (createManualOrder) saves as the signed-
-- in owner, and was relying on the public policies above. These give
-- the owner that same ability explicitly.
drop policy if exists "owner insert orders" on orders;
create policy "owner insert orders" on orders
  for insert to authenticated
  with check ((select private.is_owner()));

drop policy if exists "owner insert items" on order_items;
create policy "owner insert items" on order_items
  for insert to authenticated
  with check ((select private.is_owner()));
