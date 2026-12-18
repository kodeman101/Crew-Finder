-- Crew Finder database
-- Run once in your Supabase project: SQL Editor > New query > paste all of this > Run.
-- Safe to run again: it only creates what is missing and replaces functions and policies.

-- ---------- tables ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 30),
  color smallint not null default 0 check (color between 0 and 7),
  updated_at timestamptz not null default now()
);

create table if not exists public.crews (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 40),
  code text not null unique,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.crew_members (
  crew_id uuid not null references public.crews (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (crew_id, user_id)
);
create index if not exists crew_members_user_idx on public.crew_members (user_id);

-- One row per person: their latest position and status. Shared with everyone in any crew they belong to.
create table if not exists public.positions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  accuracy real,
  battery smallint check (battery between 0 and 100),
  status text not null default 'ok' check (status in ('ok', 'moving', 'meet', 'low', 'help')),
  note text check (char_length(note) <= 80),
  sharing boolean not null default false,
  recorded_at timestamptz,
  updated_at timestamptz not null default now()
);

-- One meet-up point per crew.
create table if not exists public.meetups (
  crew_id uuid primary key references public.crews (id) on delete cascade,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  label text not null check (char_length(trim(label)) between 1 and 40),
  meet_at timestamptz,
  note text check (char_length(note) <= 80),
  set_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

-- One festival site map per crew: a picture in the festival-maps storage bucket, plus the matching
-- spots that line it up with the real world. spots: [{ "x", "y" } on the picture in pixels, "lat", "lng"].
create table if not exists public.festival_maps (
  crew_id uuid primary key references public.crews (id) on delete cascade,
  path text not null check (split_part(path, '/', 1) = crew_id::text),
  width integer not null check (width between 1 and 4096),
  height integer not null check (height between 1 and 4096),
  spots jsonb not null check (jsonb_typeof(spots) = 'array' and jsonb_array_length(spots) between 2 and 6),
  set_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

-- keep updated_at honest
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists touch_profiles on public.profiles;
create trigger touch_profiles before insert or update on public.profiles for each row execute function public.touch_updated_at();
drop trigger if exists touch_positions on public.positions;
create trigger touch_positions before insert or update on public.positions for each row execute function public.touch_updated_at();
drop trigger if exists touch_meetups on public.meetups;
create trigger touch_meetups before insert or update on public.meetups for each row execute function public.touch_updated_at();
drop trigger if exists touch_festival_maps on public.festival_maps;
create trigger touch_festival_maps before insert or update on public.festival_maps for each row execute function public.touch_updated_at();

-- ---------- helpers used by the privacy rules ----------
create or replace function public.is_crew_member(p_crew uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.crew_members m
    where m.crew_id = p_crew and m.user_id = auth.uid()
  );
$$;

create or replace function public.shares_crew_with(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user = auth.uid() or exists (
    select 1
    from public.crew_members a
    join public.crew_members b on b.crew_id = a.crew_id
    where a.user_id = auth.uid() and b.user_id = p_user
  );
$$;

-- For storage: a file's first folder is its crew's id. True if you're in that crew.
create or replace function public.in_crew_folder(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.crew_members m
    where m.crew_id::text = split_part(p_name, '/', 1) and m.user_id = auth.uid()
  );
$$;

-- ---------- privacy rules (row level security) ----------
alter table public.profiles enable row level security;
alter table public.crews enable row level security;
alter table public.crew_members enable row level security;
alter table public.positions enable row level security;
alter table public.meetups enable row level security;
alter table public.festival_maps enable row level security;

grant select, insert, update on public.profiles to authenticated;
grant select, update on public.crews to authenticated;
grant select, delete on public.crew_members to authenticated;
grant select, insert, update on public.positions to authenticated;
grant select, insert, update, delete on public.meetups to authenticated;
grant select, insert, update, delete on public.festival_maps to authenticated;

drop policy if exists "profiles: read own and crewmates" on public.profiles;
create policy "profiles: read own and crewmates" on public.profiles
  for select to authenticated using (public.shares_crew_with(id));
drop policy if exists "profiles: create own" on public.profiles;
create policy "profiles: create own" on public.profiles
  for insert to authenticated with check (id = auth.uid());
drop policy if exists "profiles: update own" on public.profiles;
create policy "profiles: update own" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "crews: members read" on public.crews;
create policy "crews: members read" on public.crews
  for select to authenticated using (public.is_crew_member(id));
drop policy if exists "crews: creator renames" on public.crews;
create policy "crews: creator renames" on public.crews
  for update to authenticated using (created_by = auth.uid()) with check (created_by = auth.uid());

drop policy if exists "members: crew reads" on public.crew_members;
create policy "members: crew reads" on public.crew_members
  for select to authenticated using (public.is_crew_member(crew_id));
drop policy if exists "members: leave" on public.crew_members;
create policy "members: leave" on public.crew_members
  for delete to authenticated using (user_id = auth.uid());

drop policy if exists "positions: read own and crewmates" on public.positions;
create policy "positions: read own and crewmates" on public.positions
  for select to authenticated using (public.shares_crew_with(user_id));
drop policy if exists "positions: create own" on public.positions;
create policy "positions: create own" on public.positions
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "positions: update own" on public.positions;
create policy "positions: update own" on public.positions
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "meetups: crew reads" on public.meetups;
create policy "meetups: crew reads" on public.meetups
  for select to authenticated using (public.is_crew_member(crew_id));
drop policy if exists "meetups: crew sets" on public.meetups;
create policy "meetups: crew sets" on public.meetups
  for insert to authenticated with check (public.is_crew_member(crew_id) and set_by = auth.uid());
drop policy if exists "meetups: crew changes" on public.meetups;
create policy "meetups: crew changes" on public.meetups
  for update to authenticated using (public.is_crew_member(crew_id))
  with check (public.is_crew_member(crew_id) and set_by = auth.uid());
drop policy if exists "meetups: crew clears" on public.meetups;
create policy "meetups: crew clears" on public.meetups
  for delete to authenticated using (public.is_crew_member(crew_id));

-- Anyone in the crew can add the festival map, line it up again or remove it.
drop policy if exists "festival maps: crew reads" on public.festival_maps;
create policy "festival maps: crew reads" on public.festival_maps
  for select to authenticated using (public.is_crew_member(crew_id));
drop policy if exists "festival maps: crew adds" on public.festival_maps;
create policy "festival maps: crew adds" on public.festival_maps
  for insert to authenticated with check (public.is_crew_member(crew_id) and set_by = auth.uid());
drop policy if exists "festival maps: crew changes" on public.festival_maps;
create policy "festival maps: crew changes" on public.festival_maps
  for update to authenticated using (public.is_crew_member(crew_id))
  with check (public.is_crew_member(crew_id) and set_by = auth.uid());
drop policy if exists "festival maps: crew removes" on public.festival_maps;
create policy "festival maps: crew removes" on public.festival_maps
  for delete to authenticated using (public.is_crew_member(crew_id));

-- ---------- festival map pictures (Supabase Storage) ----------
-- A private bucket: pictures are only reachable through the app, by people in the crew.
-- Files are named <crew id>/<random>.jpg. JPEG only, up to 5 MB (the app sends about 0.3 to 2 MB).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('festival-maps', 'festival-maps', false, 5242880, array['image/jpeg'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "festival map files: crew reads" on storage.objects;
create policy "festival map files: crew reads" on storage.objects
  for select to authenticated using (bucket_id = 'festival-maps' and public.in_crew_folder(name));
drop policy if exists "festival map files: crew uploads" on storage.objects;
create policy "festival map files: crew uploads" on storage.objects
  for insert to authenticated with check (bucket_id = 'festival-maps' and public.in_crew_folder(name));
drop policy if exists "festival map files: crew removes" on storage.objects;
create policy "festival map files: crew removes" on storage.objects
  for delete to authenticated using (bucket_id = 'festival-maps' and public.in_crew_folder(name));

-- ---------- actions the app calls ----------
-- Create a crew with a fresh 6-character invite code (no 0/O or 1/I/L to avoid mix-ups).
create or replace function public.create_crew(p_name text) returns public.crews
language plpgsql security definer set search_path = '' as $$
declare
  v public.crews;
  v_code text;
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  i int;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  loop
    v_code := '';
    for i in 1..6 loop
      v_code := v_code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.crews c where c.code = v_code);
  end loop;
  insert into public.crews (name, code, created_by) values (trim(p_name), v_code, auth.uid()) returning * into v;
  insert into public.crew_members (crew_id, user_id) values (v.id, auth.uid());
  return v;
end $$;

-- Join a crew by its invite code.
create or replace function public.join_crew(p_code text) returns public.crews
language plpgsql security definer set search_path = '' as $$
declare
  v public.crews;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select * into v from public.crews c
   where c.code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if not found then
    raise exception 'No crew has that code. Check it and try again.' using errcode = 'P0002';
  end if;
  if (select count(*) from public.crew_members m where m.crew_id = v.id) >= 60 then
    raise exception 'That crew is full (60 people).';
  end if;
  insert into public.crew_members (crew_id, user_id) values (v.id, auth.uid()) on conflict do nothing;
  return v;
end $$;

-- Delete everything about the caller, including their sign-in.
create or replace function public.forget_me() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return; end if;
  delete from public.positions where user_id = auth.uid();
  delete from public.crew_members where user_id = auth.uid();
  delete from public.profiles where id = auth.uid();
  delete from public.crews c
   where c.created_by = auth.uid()
     and not exists (select 1 from public.crew_members m where m.crew_id = c.id);
  begin
    delete from auth.users where id = auth.uid();
  exception when insufficient_privilege then
    null; -- the app data is already gone; the empty sign-in is harmless
  end;
end $$;

revoke execute on function public.create_crew(text) from public, anon;
revoke execute on function public.join_crew(text) from public, anon;
revoke execute on function public.forget_me() from public, anon;
grant execute on function public.create_crew(text) to authenticated;
grant execute on function public.join_crew(text) to authenticated;
grant execute on function public.forget_me() to authenticated;

-- ---------- live updates ----------
do $$
declare t text;
begin
  foreach t in array array['positions', 'meetups', 'crew_members', 'profiles', 'festival_maps'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
