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
