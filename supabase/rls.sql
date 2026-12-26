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
