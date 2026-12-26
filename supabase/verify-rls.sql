-- ============================================================
-- PIECES BY P  |  Verify Row Level Security
-- Paste into the Supabase SQL Editor and run. Read-only — it
-- changes nothing, it just reports the current state.
--
-- WHAT YOU WANT TO SEE: every row says PASS. Problems sort first.
--
-- It is one query on purpose: the SQL Editor shows only the result
-- of the last statement, so separate checks would hide each other.
--
-- Why this exists: from outside the database, "no rows returned"
-- looks identical whether RLS is filtering everything out or the
-- table is simply empty. Only Postgres can tell you which it is.
-- Run this again on Polly's real project at launch, and after any
-- SQL change.
--
-- 'messages' was missing from this list until Oct 2026, which is
-- exactly the kind of gap this file is supposed to close: it holds
-- contact-form submissions — names, email addresses, whatever the
-- customer typed — so it needs the same protection as orders.
--
-- Until Dec 2026 this only checked that policies EXISTED, so an
-- open "anyone can insert" policy still showed PASS. Checks 3 and 4
-- now look at what each policy actually allows.
-- ============================================================

with tables as (
  select unnest(array[
    'site_settings', 'products', 'product_images',
    'orders', 'order_items', 'messages'
  ]) as tablename
),
owner_row as (
  -- private.owner is created by rls.sql. Read it through query_to_xml
  -- so this file still runs, and says what's wrong, on a project
  -- where it doesn't exist yet.
  select case
    when to_regclass('private.owner') is null then null
    else (xpath('/row/e/text()',
                query_to_xml('select email as e from private.owner', false, true, '')))[1]::text
  end as email
),
checks as (
  -- 1. RLS is on, with policies, for every table the shop uses.
  select
    '1 table protected' as check_name,
    t.tablename as subject,
    case
      when pt.tablename is null then 'PROBLEM — table missing; a setup file was skipped'
      when not pt.rowsecurity then 'PROBLEM — RLS is OFF, anyone with the public key can read this table'
      when (select count(*) from pg_policies p
             where p.schemaname = 'public' and p.tablename = t.tablename) = 0
        then 'PROBLEM — RLS on but no policies, so nothing is reachable at all'
      else 'PASS'
    end as verdict,
    coalesce((select string_agg(p.policyname, ', ' order by p.policyname)
                from pg_policies p
               where p.schemaname = 'public' and p.tablename = t.tablename), '(none)') as detail
  from tables t
  left join pg_tables pt on pt.schemaname = 'public' and pt.tablename = t.tablename

  union all

  -- 2. No table in the schema was left off the list above. A table
  --    created later would be silently unprotected AND unchecked.
  select
    '2 table not listed',
    pt.tablename,
    'PROBLEM — not in this file''s list; add it, and confirm it should be reachable',
    'rls_enabled = ' || pt.rowsecurity
  from pg_tables pt
  where pt.schemaname = 'public'
    and pt.tablename not in (select tablename from tables)

  union all

  -- 3. Every policy that lets a row be created, changed or removed is
  --    owner-only. "with check (true)", or a bare
  --    auth.role() = 'authenticated', lets a stranger write.
  --    Checkout and the contact form use the service-role key, which
  --    ignores RLS, so they need no policy here.
  select
    '3 write is owner-only',
    p.schemaname || '.' || p.tablename || ' / ' || p.policyname,
    'PROBLEM — lets someone other than the owner ' || lower(p.cmd),
    coalesce(p.with_check, p.qual, '(no condition)')
  from pg_policies p
  where (p.schemaname = 'public' or (p.schemaname = 'storage' and p.tablename = 'objects'))
    and p.cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
    and coalesce(p.qual, '') || coalesce(p.with_check, '') not like '%is_owner()%'

  union all

  -- 4. Nobody but the owner can read customer data, or list the photo
  --    bucket (public photo URLs don't need a policy).
  select
    '4 customer data owner-only',
    p.schemaname || '.' || p.tablename || ' / ' || p.policyname,
    'PROBLEM — someone other than the owner can read this',
    coalesce(p.qual, '(no condition)')
  from pg_policies p
  where ((p.schemaname = 'public' and p.tablename in ('orders', 'order_items', 'messages'))
         or (p.schemaname = 'storage' and p.tablename = 'objects'))
    and p.cmd in ('SELECT', 'ALL')
    and coalesce(p.qual, '') not like '%is_owner()%'

  union all

  -- 5. The owner is set, and is a real account.
  select
    '5 owner set',
    coalesce(o.email, '(none)'),
    case
      when to_regclass('private.owner') is null
        then 'PROBLEM — rls.sql has not been run since the owner check was added'
      when o.email is null
        then 'PROBLEM — run set-owner.sql; until then nobody can use the admin'
      when not exists (select 1 from auth.users u where lower(u.email) = o.email)
        then 'PROBLEM — no account has this email; run set-owner.sql again'
      else 'PASS'
    end,
    (select count(*) from auth.users)::text || ' account(s) in this project — expect 1'
  from owner_row o
)
select check_name, subject, verdict, detail
from checks
order by (verdict = 'PASS'), check_name, subject;
