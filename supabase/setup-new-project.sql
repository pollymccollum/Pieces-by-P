-- ============================================================
-- PIECES BY P  |  COMPLETE SETUP FOR A NEW SUPABASE PROJECT
--
-- GENERATED FILE - do not edit by hand.
-- Regenerate with:  npm run build:setup-sql
--
-- Paste this whole file into the Supabase SQL Editor and press Run.
-- It contains, in the required order:
--   1. schema.sql
--   2. rls.sql
--   3. storage.sql
--   4. layout-settings.sql
--   5. add-stock.sql
--   6. add-messages.sql
--   7. add-order-delete.sql
--   8. add-order-archive.sql
--   9. add-photo-focus.sql
--   10. add-charm-text.sql
--   11. add-email-status.sql
--   12. add-status-constraints.sql
--   13. add-color-options.sql
--   14. lock-public-inserts.sql
--   15. add-checkout-state.sql
--
-- Supabase will warn about "destructive operations". That is the
-- `drop policy if exists` and `create or replace function` lines, which
-- are there to make this file safely re-runnable. There is no
-- `drop table` or `delete from` anywhere in it.
--
-- DELIBERATELY EXCLUDED - do not run these as part of setup:
--   seed.sql — 12 fake pieces — dev only
--   seed-orders.sql — 8 fake customers and orders — dev only
--   add-contact-fields.sql — patches projects made before those columns existed
--   harden-stock-grants.sql — patches projects made before add-stock.sql revoked anon
--   cleanup-test-data.sql — run by hand at launch, not at setup
--   verify-rls.sql — a read-only check, run after this file
--   set-owner.sql — run by hand once Polly's account exists; holds her email
--   upgrade-live-project.sql — generated below, for a project that's already live
--   setup-new-project.sql — this file
--
-- After running this: add Polly's account (Authentication -> Users), run
-- set-owner.sql with her email, then verify-rls.sql, then
-- `npm run check:supabase`. Until set-owner.sql runs, nobody can change
-- anything in the admin.
-- ============================================================


-- ==========================================================
-- [1/15]  schema.sql
-- ==========================================================

-- ============================================================
-- PIECES BY P  |  Database schema (PostgreSQL)
-- Runs as-is on Supabase or Neon (both are Postgres).
-- Built for: Venmo orders now, Stripe card payments as a drop-in later.
-- Money is stored in whole cents (integers) to avoid rounding bugs
-- and to line up with how Stripe expects amounts.
-- ============================================================

create extension if not exists "pgcrypto";  -- enables gen_random_uuid()

-- ------------------------------------------------------------
-- 1. SITE CONTENT
-- One editable row holding all the words and shop settings
-- (brand name, announcement, hero + about + contact copy,
--  Venmo handle, shipping rules, category list).
-- The admin page reads and writes this single row.
-- ------------------------------------------------------------
create table if not exists site_settings (
  id          integer primary key default 1,
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  constraint site_settings_singleton check (id = 1)
);

-- ------------------------------------------------------------
-- 2. PRODUCTS
-- ------------------------------------------------------------
create table if not exists products (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  category     text not null default 'Necklaces',
  price_cents  integer not null default 0 check (price_cents >= 0),
  material     text default '',
  description  text default '',
  tag          text,                       -- 'New', 'Bestseller', ... null = none
  charm        text default 'heart',       -- fallback illustration when no photo
  colors       jsonb default '[]'::jsonb,  -- fallback bead colors when no photo
  custom       boolean not null default true,  -- show "make it yours" field
  -- null = made to order, unlimited (the default); 0 = sold out; N = N left.
  -- Reserved at checkout by reserve_stock() — see add-stock.sql.
  stock        integer check (stock is null or stock >= 0),
  active       boolean not null default true,  -- hide a piece without deleting it
  sort_order   integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists products_sort_idx on products (sort_order, created_at);

-- ------------------------------------------------------------
-- 3. PRODUCT PHOTOS
-- One row per uploaded photo. url points to your image storage
-- (Supabase Storage or Cloudinary, depending on the path chosen).
-- ------------------------------------------------------------
create table if not exists product_images (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references products(id) on delete cascade,
  url         text not null,
  sort_order  integer not null default 0,  -- first photo is the cover
  created_at  timestamptz not null default now()
);
create index if not exists product_images_product_idx on product_images (product_id, sort_order);

-- ------------------------------------------------------------
-- 4. ORDERS
-- payment_method starts as 'venmo'. When card payments turn on,
-- new orders come in as 'card' and a Stripe webhook flips
-- payment_status to 'paid'. No schema change needed, which is
-- what makes card payments a drop-in later.
-- ------------------------------------------------------------
create table if not exists orders (
  id                  uuid primary key default gen_random_uuid(),
  order_number        text not null unique,
  customer_name       text not null,
  -- Contact: at least one of these three is required, enforced in the app
  -- (lib/order-utils.ts). None is individually mandatory, so a customer
  -- without Instagram — or without email — can still order.
  customer_email      text,
  customer_phone      text,
  customer_instagram  text,          -- handle without the @
  address1            text not null,
  address2            text,
  city                text not null,
  state               text not null,
  zip                 text not null,
  country             text not null default 'United States',
  notes               text,
  subtotal_cents      integer not null default 0,
  shipping_cents      integer not null default 0,
  total_cents         integer not null default 0,
  payment_method      text not null default 'venmo',    -- 'venmo' | 'card'
  payment_status      text not null default 'pending',  -- 'pending' | 'paid' | 'refunded'
  fulfillment_status  text not null default 'new',      -- 'new' | 'making' | 'shipped'
  stripe_session_id   text,          -- filled in later when Stripe is added
  paid_at             timestamptz,   -- set when Polly marks paid, or by Stripe
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists orders_created_idx on orders (created_at desc);
create index if not exists orders_status_idx on orders (payment_status, fulfillment_status);

-- ------------------------------------------------------------
-- 5. ORDER LINE ITEMS
-- product_name and unit_price are snapshotted so the order log
-- stays correct even if the piece is later edited or deleted.
-- customization holds the customer's "make it yours" request.
-- ------------------------------------------------------------
create table if not exists order_items (
  id                uuid primary key default gen_random_uuid(),
  order_id          uuid not null references orders(id) on delete cascade,
  product_id        uuid references products(id) on delete set null,
  product_name      text not null,
  unit_price_cents  integer not null,
  quantity          integer not null default 1 check (quantity > 0),
  customization     text,
  line_total_cents  integer not null
);
create index if not exists order_items_order_idx on order_items (order_id);

-- ------------------------------------------------------------
-- SEED: default site settings (Polly edits these in the admin).
-- Set venmoHandle to her real Venmo before launch.
-- ------------------------------------------------------------
insert into site_settings (id, data) values (1, jsonb_build_object(
  'brand', 'Pieces by P',
  'announce', 'Handmade to order in Anderson, SC',
  'venmoHandle', '@your-venmo',
  'freeShipOver', 50,
  'flatShip', 5,
  'categories', jsonb_build_array('Necklaces', 'Bracelets', 'Chokers', 'Charms')
)) on conflict (id) do nothing;

-- ============================================================
-- Row Level Security lives in rls.sql, which must run next.
-- An older commented-out copy used to sit here; it was removed
-- because it let anyone insert orders and trusted any signed-in
-- account as the owner. Don't recreate it. Use rls.sql.
-- ============================================================


-- ==========================================================
-- [2/15]  rls.sql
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
-- [3/15]  storage.sql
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
-- [4/15]  layout-settings.sql
-- ==========================================================

-- ============================================================
-- PIECES BY P  |  Layout settings
-- Run once per Supabase project, after schema.sql.
-- Adds the section show/hide + ordering controls, per-field font choices,
-- the accent colour preset, and the header logo settings to the
-- site_settings row, so the admin's site editor has something to read
-- and write.
--
-- Uses || so it only fills in what's missing and never clobbers
-- wording Polly has already edited. Safe to re-run.
-- ============================================================

update site_settings
set data = jsonb_build_object(
  'accent', 'coral',
  'fonts', '{}'::jsonb,
  'logoUrl', null,
  'logoHeight', 40,
  'photoShape', 'square',
  'photoFit', 'cover',
  'gridSize', 'medium',
  'heroSize', 'medium',
  'heroLayout', 'side',
  'heroFit', 'cover',
  'sections', jsonb_build_array(
    jsonb_build_object('id', 'hero',    'show', true),
    jsonb_build_object('id', 'shop',    'show', true),
    jsonb_build_object('id', 'about',   'show', true),
    jsonb_build_object('id', 'contact', 'show', true)
  )
) || data
where id = 1;


-- ==========================================================
-- [5/15]  add-stock.sql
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
-- [6/15]  add-messages.sql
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
-- [7/15]  add-order-delete.sql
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
-- [8/15]  add-order-archive.sql
-- ==========================================================

-- ============================================================
-- PIECES BY P  |  Archive an order instead of deleting it
-- Run once, on every project. Safe to re-run.
--
-- Archiving is the answer to a cluttered board; deleting is for genuine
-- rubbish. An archived order keeps every detail — what was bought, what it
-- cost, where it went — it just stops competing for attention.
--
-- A timestamp rather than a boolean, so "when did she consider this done?"
-- is answerable later. NULL = still on the board.
--
-- No new RLS policy needed: rls.sql already grants the owner UPDATE on
-- orders, and this is an UPDATE. Contrast add-order-delete.sql, which had
-- to add a policy because DELETE was never granted.
-- ============================================================

alter table orders
  add column if not exists archived_at timestamptz;

-- The board's default view is "not archived", and that runs on every load
-- of the orders page.
create index if not exists orders_archived_idx
  on orders (archived_at)
  where archived_at is null;

-- Verify: expect one row, archived_at / timestamp with time zone / YES
select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public'
  and table_name = 'orders'
  and column_name = 'archived_at';


-- ==========================================================
-- [9/15]  add-photo-focus.sql
-- ==========================================================

-- ============================================================
-- PIECES BY P  |  Let the owner position each photo in its tile
-- Run once, on every project. Safe to re-run.
--
-- The shop grid crops photos to a fixed shape, and the crop defaults to
-- the middle of the image. That is wrong as often as it is right: a
-- necklace photographed slightly off-centre loses its pendant, and the
-- only fix was re-cropping the file and re-uploading it.
--
-- These two numbers are a focal point in percent — the part of the photo
-- that must stay visible when the tile crops. They feed CSS object-position
-- directly, so nothing is ever written to the image file: the original
-- upload is untouched and she can reposition as many times as she likes.
--
-- 50/50 is dead centre, which is exactly today's behaviour, so existing
-- photos look identical until she moves one.
--
-- No new RLS policy needed: rls.sql already grants the owner ALL on
-- product_images.
-- ============================================================

alter table product_images
  add column if not exists focal_x smallint not null default 50,
  add column if not exists focal_y smallint not null default 50,
  -- Zoom as a percentage. 100 = the photo exactly fills the tile.
  --
  -- Zoom is what makes panning work in both directions. At 100 a portrait
  -- photo in a square tile is already exactly as wide as the frame, so there
  -- is nothing hidden to the left or right to slide into view and only the
  -- vertical crop can be chosen. Above 100 the photo overflows on both axes
  -- and she can move it anywhere.
  add column if not exists zoom smallint not null default 100;

-- Percentages. Anything outside 0–100 would be a bug in the admin, not a
-- crop the owner chose, so the database refuses it.
alter table product_images
  drop constraint if exists product_images_focal_range;

alter table product_images
  add constraint product_images_focal_range
  check (
    focal_x between 0 and 100
    and focal_y between 0 and 100
    -- Past 3x, a phone photo of a small piece is visibly mushy. The admin
    -- stops at the same place.
    and zoom between 100 and 300
  );

-- Verify: expect three rows, all smallint (50 / 50 / 100)
select column_name, data_type, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name = 'product_images'
  and column_name in ('focal_x', 'focal_y', 'zoom')
order by column_name;


-- ==========================================================
-- [10/15]  add-charm-text.sql
-- ==========================================================

-- ============================================================
-- PIECES BY P  |  Lettered illustration charm
-- Run once, on every project. Safe to re-run.
--
-- products.charm picks the shape drawn on the beaded-strand illustration
-- (the placeholder shown before a piece has photos). It was heart / star /
-- coin only. Setting charm = 'text' draws a small gold charm carrying this
-- wording instead, so an initial or a short word can appear the way it
-- would on the real piece.
--
-- Only read when charm = 'text'. Left over from a change of mind, it does
-- nothing.
--
-- No new RLS policy needed: rls.sql already grants the owner ALL on products.
-- ============================================================

alter table products
  add column if not exists charm_text text;

-- The charm is a few millimetres wide in the drawing; more than a dozen
-- characters cannot be rendered legibly, so the database says so too.
alter table products
  drop constraint if exists products_charm_text_len;

alter table products
  add constraint products_charm_text_len
  check (charm_text is null or char_length(charm_text) <= 12);

-- Verify: expect one row
select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public'
  and table_name = 'products'
  and column_name = 'charm_text';


-- ==========================================================
-- [11/15]  add-email-status.sql
-- ==========================================================

-- ============================================================
-- PIECES BY P  |  Record whether the confirmation email got out
-- Run once, on every project. Safe to re-run.
--
-- Sending is best-effort by design: a mail failure must never fail an order,
-- because a customer whose confirmation bounced still has a real order and
-- Polly can still see it. But until now the only trace of a failure was a
-- console.error in Netlify's function logs, which nobody is watching.
--
-- A Brevo outage, an expired key, or an exhausted daily quota would mean
-- customers quietly stop receiving confirmations, and the first anyone hears
-- of it is somebody asking whether their order went through.
--
-- Writing the outcome onto the order puts it where Polly is already looking.
--
--   null      — not attempted (email not configured, or an older order)
--   'sent'    — Brevo accepted it
--   'failed'  — it did not go; the reason is in the logs
--   'skipped' — held back deliberately, because the hour looked like abuse
--               rather than trade. See orderEmailBudgetSpent() in
--               lib/rate-limit.ts: the order is always saved, only the
--               automatic receipt pauses.
-- ============================================================

alter table orders
  add column if not exists confirmation_email text;

alter table orders drop constraint if exists orders_confirmation_email_valid;
alter table orders
  add constraint orders_confirmation_email_valid
  check (confirmation_email is null or confirmation_email in ('sent', 'failed', 'skipped'));

-- Verify: expect one row
select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public'
  and table_name = 'orders'
  and column_name = 'confirmation_email';


-- ==========================================================
-- [12/15]  add-status-constraints.sql
-- ==========================================================

-- ============================================================
-- PIECES BY P  |  Teach the database the values it will accept
-- Run once, on every project. Safe to re-run.
--
-- The status columns were plain `text` with their valid values written in a
-- comment beside them. The app has always validated all four correctly, so
-- nothing has ever written a bad one — but a comment is not a constraint.
-- One hand-run UPDATE in the SQL editor, or one future code path that skips
-- the server action, could store a status nothing renders, and it would stay
-- invisible until an order looked wrong on the board.
--
-- The same reasoning for stock: reserve_stock() cannot take it below zero,
-- and the admin refuses a negative number, but the column itself would
-- happily hold -4.
--
-- If any of these fail on an existing project, that IS the finding: something
-- already wrote a value the app can't render. Fix the row, then re-run.
-- ============================================================

alter table orders drop constraint if exists orders_payment_method_valid;
alter table orders
  add constraint orders_payment_method_valid
  check (payment_method in ('venmo', 'card'));

alter table orders drop constraint if exists orders_payment_status_valid;
alter table orders
  add constraint orders_payment_status_valid
  check (payment_status in ('pending', 'paid', 'refunded'));

alter table orders drop constraint if exists orders_fulfillment_status_valid;
alter table orders
  add constraint orders_fulfillment_status_valid
  check (fulfillment_status in ('new', 'making', 'shipped'));

-- Money is stored in integer cents and can never be negative.
alter table orders drop constraint if exists orders_totals_not_negative;
alter table orders
  add constraint orders_totals_not_negative
  check (subtotal_cents >= 0 and shipping_cents >= 0 and total_cents >= 0);

-- null = made to order, unlimited. A number is a real count.
alter table products drop constraint if exists products_stock_not_negative;
alter table products
  add constraint products_stock_not_negative
  check (stock is null or stock >= 0);

alter table products drop constraint if exists products_price_not_negative;
alter table products
  add constraint products_price_not_negative
  check (price_cents >= 0);

-- Verify: expect six rows
select conname as constraint_name
from pg_constraint
where conrelid in ('orders'::regclass, 'products'::regclass)
  and contype = 'c'
  and conname in (
    'orders_payment_method_valid',
    'orders_payment_status_valid',
    'orders_fulfillment_status_valid',
    'orders_totals_not_negative',
    'products_stock_not_negative',
    'products_price_not_negative'
  )
order by conname;


-- ==========================================================
-- [13/15]  add-color-options.sql
-- ==========================================================

-- ============================================================
-- PIECES BY P  |  Per-piece colour combinations
-- Run once, on every project. Safe to re-run.
--
-- Polly makes the same design in several colourways, and until now the only
-- way for a customer to ask for one was to type it into the "make it yours"
-- box and hope it was read correctly. This gives each piece its own list of
-- combinations, shown as buttons, so the choice is made rather than described.
--
-- products.color_options — the list she offers, in the order she wants them
--   shown. Empty (the default) means this piece has no colourways and the
--   picker doesn't appear at all, which is how every existing piece behaves.
--
--   NOT the same as products.colors, which is a list of hex values used to
--   draw the beaded-strand illustration for pieces with no photo yet. Two
--   different jobs, deliberately two different columns.
--
-- order_items.color — what the customer actually chose, copied onto the order
--   the way product_name and unit_price_cents already are. Stored as text, not
--   as a reference: if Polly renames or removes a colourway next month, an
--   order placed today must still say what was ordered.
-- ============================================================

alter table products
  add column if not exists color_options text[] not null default '{}';

alter table order_items
  add column if not exists color text;

-- A colourway is a short label like 'Red/Blue/White'. The admin caps each at
-- 60 characters and the list at 40; the database backs both up.
--
-- The per-element test lives in a function because a CHECK constraint may not
-- contain a subquery, and there is no way to test every element of an array
-- inline without one. A CHECK may call a function, and the function may
-- contain the query — which is the standard way around this.
--
-- IMMUTABLE because it reads nothing but its own argument, which is what
-- makes it legal in a constraint at all.
create or replace function color_options_valid(opts text[])
returns boolean
language sql
immutable
set search_path = pg_catalog
as $$
  select coalesce(bool_and(length(o) between 1 and 60), true)
  from unnest(opts) as o;
$$;

alter table products drop constraint if exists products_color_options_sane;
alter table products
  add constraint products_color_options_sane
  check (
    coalesce(array_length(color_options, 1), 0) <= 40
    and color_options_valid(color_options)
  );

-- Verify: expect two rows
select table_name, column_name, data_type
from information_schema.columns
where table_schema = 'public'
  and (
    (table_name = 'products' and column_name = 'color_options')
    or (table_name = 'order_items' and column_name = 'color')
  )
order by table_name;


-- ==========================================================
-- [14/15]  lock-public-inserts.sql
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


-- ==========================================================
-- [15/15]  add-checkout-state.sql
-- ==========================================================

-- ============================================================
-- PIECES BY P  |  Track website checkouts, and settle unpaid ones safely
-- Run once per project, BEFORE deploying the site code that uses it.
-- Safe to re-run. Safe with the older site code: it only adds an
-- unused column and a function.
--
-- 1. orders.checkout_state
--    Set by the website's card checkout, never by an order Polly types
--    in herself:
--      'open'       — the customer is on (or left) Stripe's payment page.
--                     Hidden from her board; it isn't a sale yet.
--      'processing' — checkout finished but a bank payment is still on
--                     its way. Shown on her board: don't ship yet.
--      'failed'     — that bank payment bounced. Shown, stock returned.
--    null means "not a website card checkout" (Venmo, manual orders,
--    and every order created before this file).
--
-- 2. settle_unpaid_checkout(order_id, outcome)
--    Returns an unpaid checkout's stock AND removes or marks the order
--    in one transaction: both happen, or neither does. Before this, the
--    two were separate steps, so a failure halfway could lose stock or
--    return it twice. The row is locked first, so a payment landing at
--    the same moment can't slip between the check and the change.
-- ============================================================

alter table orders add column if not exists checkout_state text;

alter table orders drop constraint if exists orders_checkout_state_valid;
alter table orders
  add constraint orders_checkout_state_valid
  check (checkout_state is null or checkout_state in ('open', 'processing', 'failed'));

-- outcome 'abandoned': checkout expired, or its payment page never opened.
--                      Stock goes back and the order is deleted.
-- outcome 'failed':    a bank payment bounced. Stock goes back and the
--                      order is kept, marked 'failed', for Polly's records.
--
-- Returns what it did: 'deleted', 'failed', or why it did nothing —
-- 'missing', 'not_pending' (it was paid), 'already_failed', 'processing'
-- (a bank payment is in flight; an expiry must never cancel that).
create or replace function settle_unpaid_checkout(p_order_id uuid, p_outcome text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_state  text;
begin
  if p_outcome is null or p_outcome not in ('abandoned', 'failed') then
    raise exception 'BAD_OUTCOME:%', p_outcome;
  end if;

  select payment_status, checkout_state
    into v_status, v_state
    from orders
   where id = p_order_id
     for update;

  if not found then return 'missing'; end if;
  if v_status <> 'pending' then return 'not_pending'; end if;
  if v_state = 'failed' then return 'already_failed'; end if;
  if p_outcome = 'abandoned' and v_state = 'processing' then return 'processing'; end if;

  -- One update per product, with quantities summed first, so two lines of
  -- the same piece (two colours, say) both come back.
  update products p
     set stock = p.stock + i.qty
    from (
      select product_id, sum(quantity)::integer as qty
        from order_items
       where order_id = p_order_id
         and product_id is not null
       group by product_id
    ) i
   where p.id = i.product_id
     and p.stock is not null;

  if p_outcome = 'abandoned' then
    delete from orders where id = p_order_id;
    return 'deleted';
  end if;

  update orders
     set checkout_state = 'failed',
         updated_at = now()
   where id = p_order_id;
  return 'failed';
end;
$$;

-- This function can delete orders, so only the server may call it. Supabase
-- grants new functions to anon and authenticated by default; both are
-- removed here. The site calls it with the service-role key, which never
-- reaches a browser.
revoke all on function settle_unpaid_checkout(uuid, text) from public, anon, authenticated;
grant execute on function settle_unpaid_checkout(uuid, text) to service_role;
