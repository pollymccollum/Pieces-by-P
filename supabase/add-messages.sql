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
