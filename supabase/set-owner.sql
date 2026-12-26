-- ============================================================
-- PIECES BY P  |  Say which account is the owner
-- Run once per project, AFTER Polly's account exists
-- (Authentication -> Users), and BEFORE re-running rls.sql on a
-- project that already has accounts. Safe to re-run; the last run wins.
--
-- 1. Replace the address on the line marked  <-- EDIT  with the email
--    Polly signs in to /admin with. The same address as ADMIN_EMAIL in
--    Netlify.
-- 2. Run. It refuses, and changes nothing, if that address isn't an
--    account in this project, so a typo can't lock her out.
--
-- Deliberately not in setup-new-project.sql: a new project has no
-- accounts yet, and her email shouldn't be committed to the repo.
-- ============================================================

create schema if not exists private;
create table if not exists private.owner (
  only_one boolean primary key default true check (only_one),  -- one row, ever
  email    text not null check (email = lower(btrim(email)) and email like '%_@_%')
);
revoke all on all tables in schema private from public, anon, authenticated;

do $$
declare
  v_email text := lower(btrim('owner@example.com'));   -- <-- EDIT
begin
  if v_email = 'owner@example.com' then
    raise exception 'Put Polly''s login email on the line marked EDIT, then run again.';
  end if;

  if not exists (select 1 from auth.users where lower(email) = v_email) then
    raise exception using
      message = format('No account with the email %s exists in this project.', v_email),
      hint    = 'Check Authentication -> Users for the exact address she signs in with.';
  end if;

  insert into private.owner (only_one, email) values (true, v_email)
  on conflict (only_one) do update set email = excluded.email;

  raise notice 'Owner set to %', v_email;
end;
$$;

-- Expect exactly one row: her address.
select email as owner_email from private.owner;
