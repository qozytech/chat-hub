-- CHATTORA production data model (v2)
-- Run this in a fresh Supabase project after enabling Phone authentication.
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'CHATTORA member',
  avatar_path text,
  about text not null default '',
  last_seen_at timestamptz,
  is_online boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('direct','group')),
  title text,
  created_by uuid not null references auth.users(id) on delete restrict,
  -- A stable, sorted pair key prevents duplicate direct conversations.
  direct_key text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'direct' and direct_key is not null) or (kind = 'group' and direct_key is null))
);

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','admin','member')),
  joined_at timestamptz not null default now(),
  muted_until timestamptz,
  archived_at timestamptz,
  primary key (conversation_id, user_id)
);
create index if not exists conversation_members_user_idx on public.conversation_members(user_id);

create or replace function public.is_conversation_member(p_conversation_id uuid, p_user_id uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.conversation_members cm where cm.conversation_id = p_conversation_id and cm.user_id = p_user_id); $$;

create or replace function public.is_conversation_admin(p_conversation_id uuid, p_user_id uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.conversation_members cm where cm.conversation_id = p_conversation_id and cm.user_id = p_user_id and cm.role in ('owner','admin')); $$;

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete restrict,
  message_type text not null default 'text' check (message_type in ('text','voice','image','video','file','system')),
  body text,
  media_path text,
  media_mime text,
  media_size bigint,
  reply_to uuid references public.chat_messages(id) on delete set null,
  edited_at timestamptz,
  deleted_for_everyone_at timestamptz,
  created_at timestamptz not null default now(),
  check (
    deleted_for_everyone_at is not null
    or (message_type = 'text' and body is not null and length(body) <= 10000)
    or (message_type = 'system' and body is not null)
    or (message_type in ('voice','image','video','file') and media_path is not null)
  )
);
create index if not exists chat_messages_conversation_created_idx on public.chat_messages(conversation_id, created_at desc);

create table if not exists public.message_receipts (
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  delivered_at timestamptz,
  read_at timestamptz,
  primary key (message_id, user_id)
);

create table if not exists public.message_hidden_for (
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  hidden_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

-- Secure message deletion helpers. "For me" hides only the caller's copy.
create or replace function public.delete_message_for_me(p_message_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not exists (
    select 1 from public.chat_messages m
    where m.id = p_message_id and public.is_conversation_member(m.conversation_id)
  ) then
    raise exception 'Message not found';
  end if;
  insert into public.message_hidden_for(message_id, user_id)
  values (p_message_id, auth.uid())
  on conflict (message_id, user_id) do nothing;
end; $$;

-- "For everyone" is limited to the sender and a 15-minute window.
create or replace function public.delete_message_for_everyone(p_message_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
  update public.chat_messages
  set body = null,
      media_path = null,
      deleted_for_everyone_at = now()
  where id = p_message_id
    and sender_id = auth.uid()
    and deleted_for_everyone_at is null
    and created_at >= now() - interval '15 minutes'
    and public.is_conversation_member(conversation_id);
  if not found then
    raise exception 'Message cannot be deleted for everyone';
  end if;
end; $$;

revoke all on function public.delete_message_for_me(uuid) from public;
revoke all on function public.delete_message_for_everyone(uuid) from public;
grant execute on function public.delete_message_for_me(uuid) to authenticated;
grant execute on function public.delete_message_for_everyone(uuid) to authenticated;

create table if not exists public.user_blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

create table if not exists public.user_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reported_user_id uuid references auth.users(id) on delete set null,
  conversation_id uuid references public.conversations(id) on delete set null,
  message_id uuid references public.chat_messages(id) on delete set null,
  reason text not null check (length(reason) between 3 and 1000),
  created_at timestamptz not null default now()
);

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null,
  subscription jsonb not null,
  device_label text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  unique(user_id, endpoint)
);

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end; $$;

drop trigger if exists profiles_touch_updated_at on public.profiles;
create trigger profiles_touch_updated_at before update on public.profiles for each row execute function public.touch_updated_at();
drop trigger if exists conversations_touch_updated_at on public.conversations;
create trigger conversations_touch_updated_at before update on public.conversations for each row execute function public.touch_updated_at();

-- Create a profile automatically for every newly authenticated phone user.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles (id) values (new.id)
  on conflict (id) do nothing;
  return new;
end; $$;
drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile after insert or update of phone on auth.users
for each row execute function public.handle_new_user();

alter table public.profiles enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.chat_messages enable row level security;
alter table public.message_receipts enable row level security;
alter table public.message_hidden_for enable row level security;
alter table public.user_blocks enable row level security;
alter table public.user_reports enable row level security;
alter table public.push_subscriptions enable row level security;

-- Profiles: authenticated users can discover profiles; only owners edit their profile.
drop policy if exists "Profiles visible to authenticated users" on public.profiles;
create policy "Profiles visible to authenticated users" on public.profiles for select to authenticated using (true);
drop policy if exists "Users update own profile" on public.profiles;
create policy "Users update own profile" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
drop policy if exists "Users insert own profile" on public.profiles;
create policy "Users insert own profile" on public.profiles for insert to authenticated with check (id = auth.uid());

-- Create a direct conversation by exact phone number without exposing the phone directory.
create or replace function public.create_direct_conversation_by_phone(p_phone text)
returns uuid language plpgsql security definer set search_path = public, auth
as $$
declare
  v_other_user uuid;
  v_conversation_id uuid;
  v_direct_key text;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if p_phone is null or length(trim(p_phone)) < 7 or length(trim(p_phone)) > 20 then
    raise exception 'Enter a valid phone number including country code';
  end if;

  select id into v_other_user
  from auth.users
  where phone = trim(p_phone)
  limit 1;

  if v_other_user is null then raise exception 'No CHATTORA account was found for that phone number'; end if;
  if v_other_user = auth.uid() then raise exception 'You cannot start a chat with your own number'; end if;

  if exists (
    select 1 from public.user_blocks b
    where (b.blocker_id = auth.uid() and b.blocked_id = v_other_user)
       or (b.blocker_id = v_other_user and b.blocked_id = auth.uid())
  ) then raise exception 'This conversation is unavailable'; end if;

  v_direct_key := least(auth.uid()::text, v_other_user::text) || ':' || greatest(auth.uid()::text, v_other_user::text);

  insert into public.conversations(kind, created_by, direct_key)
  values ('direct', auth.uid(), v_direct_key)
  on conflict (direct_key) do update set direct_key = excluded.direct_key
  returning id into v_conversation_id;

  insert into public.conversation_members(conversation_id, user_id, role)
  values (v_conversation_id, auth.uid(), 'owner'), (v_conversation_id, v_other_user, 'member')
  on conflict (conversation_id, user_id) do nothing;

  return v_conversation_id;
end;
$;
revoke all on function public.create_direct_conversation_by_phone(text) from public;
grant execute on function public.create_direct_conversation_by_phone(text) to authenticated;

-- Ensure profiles exist for users who signed up before this schema was installed.
insert into public.profiles(id)
select id from auth.users
on conflict (id) do nothing;

-- Conversations and memberships are visible only to members.
drop policy if exists "Members read their conversations" on public.conversations;
create policy "Members read their conversations" on public.conversations for select to authenticated using (public.is_conversation_member(id));
drop policy if exists "Authenticated users create conversations" on public.conversations;
create policy "Authenticated users create conversations" on public.conversations for insert to authenticated with check (created_by = auth.uid());
drop policy if exists "Admins update conversations" on public.conversations;
create policy "Admins update conversations" on public.conversations for update to authenticated using (public.is_conversation_admin(id)) with check (public.is_conversation_admin(id));

drop policy if exists "Members read memberships" on public.conversation_members;
create policy "Members read memberships" on public.conversation_members for select to authenticated using (public.is_conversation_member(conversation_id));
drop policy if exists "Members add themselves or admins add members" on public.conversation_members;
drop policy if exists "Creators add themselves and admins add members" on public.conversation_members;
create policy "Creators add themselves and admins add members" on public.conversation_members for insert to authenticated with check (public.is_conversation_admin(conversation_id) or (user_id = auth.uid() and exists (select 1 from public.conversations c where c.id = conversation_id and c.created_by = auth.uid())));
drop policy if exists "Admins update memberships" on public.conversation_members;
create policy "Admins update memberships" on public.conversation_members for update to authenticated using (public.is_conversation_admin(conversation_id)) with check (public.is_conversation_admin(conversation_id));
drop policy if exists "Users leave or admins remove members" on public.conversation_members;
create policy "Users leave or admins remove members" on public.conversation_members for delete to authenticated using (user_id = auth.uid() or public.is_conversation_admin(conversation_id));

-- Messages: only conversation members can read/send. Sender controls edits/deletion.
drop policy if exists "Members read conversation messages" on public.chat_messages;
create policy "Members read conversation messages" on public.chat_messages for select to authenticated using (public.is_conversation_member(conversation_id));
drop policy if exists "Members send as themselves" on public.chat_messages;
create policy "Members send as themselves" on public.chat_messages for insert to authenticated with check (sender_id = auth.uid() and public.is_conversation_member(conversation_id));
drop policy if exists "Senders edit own messages" on public.chat_messages;
create policy "Senders edit own messages" on public.chat_messages for update to authenticated using (sender_id = auth.uid() and deleted_for_everyone_at is null) with check (sender_id = auth.uid() and (deleted_for_everyone_at is null or created_at >= now() - interval '15 minutes'));

-- Receipt visibility is limited to participants in the associated conversation.
drop policy if exists "Conversation members read receipts" on public.message_receipts;
create policy "Conversation members read receipts" on public.message_receipts for select to authenticated
using (exists (select 1 from public.chat_messages m where m.id = message_id and public.is_conversation_member(m.conversation_id)));
drop policy if exists "Users create own receipts" on public.message_receipts;
create policy "Users create own receipts" on public.message_receipts for insert to authenticated
with check (user_id = auth.uid() and exists (select 1 from public.chat_messages m where m.id = message_id and public.is_conversation_member(m.conversation_id) and m.sender_id <> auth.uid()));
drop policy if exists "Users update own receipts" on public.message_receipts;
create policy "Users update own receipts" on public.message_receipts for update to authenticated
using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "Users manage their hidden messages" on public.message_hidden_for;
create policy "Users manage their hidden messages" on public.message_hidden_for for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "Users manage own blocks" on public.user_blocks;
create policy "Users manage own blocks" on public.user_blocks for all to authenticated using (blocker_id = auth.uid()) with check (blocker_id = auth.uid());
drop policy if exists "Users submit reports" on public.user_reports;
create policy "Users submit reports" on public.user_reports for insert to authenticated with check (reporter_id = auth.uid());
drop policy if exists "Users read own reports" on public.user_reports;
create policy "Users read own reports" on public.user_reports for select to authenticated using (reporter_id = auth.uid());
drop policy if exists "Users manage own push subscriptions" on public.push_subscriptions;
create policy "Users manage own push subscriptions" on public.push_subscriptions for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Private media: objects live under <auth.uid()>/<conversation-id>/<filename>.
insert into storage.buckets (id, name, public, file_size_limit)
values ('chat-media', 'chat-media', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;
drop policy if exists "Conversation members upload media" on storage.objects;
create policy "Conversation members upload media" on storage.objects for insert to authenticated
with check (bucket_id = 'chat-media' and (storage.foldername(name))[1] = auth.uid()::text and public.is_conversation_member(((storage.foldername(name))[2])::uuid));
drop policy if exists "Conversation members read media" on storage.objects;
create policy "Conversation members read media" on storage.objects for select to authenticated
using (bucket_id = 'chat-media' and public.is_conversation_member(((storage.foldername(name))[2])::uuid));
drop policy if exists "Owners delete their uploaded media" on storage.objects;
create policy "Owners delete their uploaded media" on storage.objects for delete to authenticated
using (bucket_id = 'chat-media' and (storage.foldername(name))[1] = auth.uid()::text);

-- Enable realtime for the tables used by live inbox/chat updates.
-- Use dynamic SQL because ALTER PUBLICATION is a utility command inside a DO block.
do $$
begin
  execute 'alter publication supabase_realtime add table public.chat_messages';
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;

do $$
begin
  execute 'alter publication supabase_realtime add table public.message_receipts';
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;
