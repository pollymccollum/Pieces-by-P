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
  with check (auth.role() = 'authenticated');

drop policy if exists "owner insert items" on order_items;
create policy "owner insert items" on order_items
  for insert to authenticated
  with check (auth.role() = 'authenticated');
