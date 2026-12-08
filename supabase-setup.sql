-- =============================================================================
-- Memory Helper — Supabase Schema Setup
-- Run this once in your project's SQL Editor after creating a new project.
-- =============================================================================

-- ── Enable the UUID extension (usually already enabled on Supabase) ──────────
create extension if not exists "pgcrypto";

-- ── Profiles ─────────────────────────────────────────────────────────────────
-- One row per auth user, mirroring what the app shows in the sidebar.

create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  full_name   text not null default '',
  username    text          default '',
  bio         text          default '',
  school      text          default '',
  grade       text          default '',
  avatar      text          default '',
  created_at  timestamptz   default now()
);

alter table public.profiles enable row level security;

create policy "Users read own profile"
  on public.profiles for select
  using (auth.uid() = id);

create policy "Users write own profile"
  on public.profiles for insert
  with check (auth.uid() = id);

create policy "Users update own profile"
  on public.profiles for update
  using (auth.uid() = id);

-- ── Username → email index (for login-by-username lookup) ────────────────────
-- Allows the app to find the email address for a given username so it can
-- sign in via Supabase Auth (which requires email+password).

create table if not exists public.user_index (
  username  text primary key,
  email     text not null,
  user_id   uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz default now()
);

alter table public.user_index enable row level security;

-- Only the row owner can see their own mapping row; anyone can look up
-- by username (anon select is needed for the login-by-username feature).
create policy "Anyone can read username index"
  on public.user_index for select
  using (true);

create policy "Owner can insert own index row"
  on public.user_index for insert
  with check (auth.uid() = user_id);

-- ── Reminders (tasks) ────────────────────────────────────────────────────────

create table if not exists public.reminders (
  id          text        primary key,
  user_id     uuid        not null references auth.users(id) on delete cascade,
  title       text        not null default '',
  description text                 default '',
  subject     text                 default '',
  teacher     text                 default '',
  date        text                 default '',  -- YYYY-MM-DD
  time        text                 default '',  -- HH:MM
  priority    text        not null default 'normal' check (priority in ('normal','important','urgent')),
  completed   boolean     not null default false,
  completed_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table public.reminders enable row level security;

create policy "Users read own reminders"
  on public.reminders for select
  using (auth.uid() = user_id);

create policy "Users insert own reminders"
  on public.reminders for insert
  with check (auth.uid() = user_id);

create policy "Users update own reminders"
  on public.reminders for update
  using (auth.uid() = user_id);

create policy "Users delete own reminders"
  on public.reminders for delete
  using (auth.uid() = user_id);

-- Auto-update updated_at
create or replace function update_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists reminders_updated_at on public.reminders;
create trigger reminders_updated_at
  before update on public.reminders
  for each row execute function update_updated_at();

-- ── Subjects ──────────────────────────────────────────────────────────────────

create table if not exists public.subjects (
  id          text        primary key,
  user_id     uuid        not null references auth.users(id) on delete cascade,
  name        text        not null default '',
  color       text                 default '#2563eb',
  created_at  timestamptz not null default now()
);

alter table public.subjects enable row level security;

create policy "Users read own subjects"
  on public.subjects for select using (auth.uid() = user_id);
create policy "Users insert own subjects"
  on public.subjects for insert with check (auth.uid() = user_id);
create policy "Users update own subjects"
  on public.subjects for update using (auth.uid() = user_id);
create policy "Users delete own subjects"
  on public.subjects for delete using (auth.uid() = user_id);

-- ── Teachers ──────────────────────────────────────────────────────────────────

create table if not exists public.teachers (
  id          text        primary key,
  user_id     uuid        not null references auth.users(id) on delete cascade,
  name        text        not null default '',
  created_at  timestamptz not null default now()
);

alter table public.teachers enable row level security;

create policy "Users read own teachers"
  on public.teachers for select using (auth.uid() = user_id);
create policy "Users insert own teachers"
  on public.teachers for insert with check (auth.uid() = user_id);
create policy "Users update own teachers"
  on public.teachers for update using (auth.uid() = user_id);
create policy "Users delete own teachers"
  on public.teachers for delete using (auth.uid() = user_id);

-- ── Done ──────────────────────────────────────────────────────────────────────
-- Optionally enable email auto-confirmation:
--   Auth → Providers → Email → disable "Confirm email"
-- This lets new users log in immediately after registering.
