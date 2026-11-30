create extension if not exists pgcrypto;
create table if not exists public.messages (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 phone text not null default '',
 body text,
 audio_url text,
 created_at timestamptz not null default now(),
 constraint message_has_content check (body is not null or audio_url is not null)
);
alter table public.messages enable row level security;
create policy "Authenticated users can read messages" on public.messages for select to authenticated using (true);
create policy "Users can send messages as themselves" on public.messages for insert to authenticated with check (auth.uid() = user_id);
alter publication supabase_realtime add table public.messages;
insert into storage.buckets (id,name,public) values ('voice-notes','voice-notes',true) on conflict (id) do nothing;
create policy "Authenticated users can upload voice notes" on storage.objects for insert to authenticated with check (bucket_id = 'voice-notes' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "Voice notes are readable" on storage.objects for select to public using (bucket_id = 'voice-notes');
