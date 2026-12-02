export const SUPABASE_SETUP_SQL = `-- NurseMate: skema Supabase lengkap (idempoten)
create extension if not exists pgcrypto;

-- Profil, dibuat otomatis saat pengguna mendaftar
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  university text,
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', ''))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

alter table public.profiles enable row level security;
drop policy if exists "profiles_own" on public.profiles;
create policy "profiles_own" on public.profiles for all
  using (id = auth.uid()) with check (id = auth.uid());

-- Mata kuliah / KRS
create table if not exists public.courses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null, code text, sks int, semester int, lecturer text,
  day_of_week int check (day_of_week between 0 and 6),
  start_time time, end_time time, room text, color text,
  analysis jsonb,
  created_at timestamptz not null default now()
);

-- Modul
create table if not exists public.modules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  course_id uuid references public.courses(id) on delete set null,
  title text not null, file_path text, file_type text, size_bytes bigint,
  extracted_text text,
  status text not null default 'uploaded' check (status in ('uploaded','processing','ready','failed')),
  error text,
  created_at timestamptz not null default now()
);

create table if not exists public.summaries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  module_id uuid not null references public.modules(id) on delete cascade,
  kind text not null default 'full',
  content jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists public.animations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  module_id uuid references public.modules(id) on delete set null,
  topic text not null,
  scenes jsonb not null default '[]',
  created_at timestamptz not null default now()
);

-- Soal dan flashcard
create table if not exists public.quizzes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  module_ids uuid[] not null default '{}',
  title text not null, config jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  quiz_id uuid not null references public.quizzes(id) on delete cascade,
  type text not null check (type in ('mcq','sata','case','truefalse','short')),
  stem text not null, options jsonb, answer jsonb not null,
  explanation text, topic text, bloom text, source_ref text,
  created_at timestamptz not null default now()
);

create table if not exists public.quiz_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  quiz_id uuid not null references public.quizzes(id) on delete cascade,
  score numeric, total int, answers jsonb not null default '[]',
  started_at timestamptz not null default now(), finished_at timestamptz
);

create table if not exists public.flashcards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  question_id uuid references public.questions(id) on delete set null,
  front text not null, back text not null,
  ease numeric not null default 2.5, interval_days int not null default 0,
  reps int not null default 0, due_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

-- Jadwal dan Pomodoro
create table if not exists public.schedules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  course_id uuid references public.courses(id) on delete set null,
  title text not null,
  kind text not null default 'kuliah' check (kind in ('kuliah','praktikum','ujian','osce','tugas','belajar')),
  starts_at timestamptz not null, ends_at timestamptz,
  repeat_weekly boolean not null default false,
  remind_minutes int[] not null default '{30}',
  notes text, done boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.pomodoro_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  course_id uuid references public.courses(id) on delete set null,
  phase text not null default 'focus' check (phase in ('focus','short_break','long_break')),
  planned_minutes int not null, actual_minutes int,
  completed boolean not null default false,
  started_at timestamptz not null default now(), ended_at timestamptz
);

-- OSCE
create table if not exists public.osce_stations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null, description text,
  source_module_id uuid references public.modules(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.osce_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  station_id uuid not null references public.osce_stations(id) on delete cascade,
  position int not null, section text, label text not null,
  groups jsonb not null default '[]',
  critical boolean not null default false,
  weight int not null default 1 check (weight > 0),
  must_order boolean not null default false,
  reference_text text,
  meaning text,
  verify boolean not null default false
);

alter table public.osce_items add column if not exists meaning text;
alter table public.osce_items add column if not exists verify boolean not null default false;

create table if not exists public.osce_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  station_id uuid not null references public.osce_stations(id) on delete cascade,
  mode text not null check (mode in ('latihan','ujian')),
  transcript text, duration_seconds int, score numeric, mistakes int, analysis jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.osce_attempt_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  attempt_id uuid not null references public.osce_attempts(id) on delete cascade,
  item_id uuid references public.osce_items(id) on delete set null,
  status text not null check (status in ('met','partial','incorrect','missed')),
  evidence text, reason text, correction text
);

-- Riwayat agen pencari
create table if not exists public.search_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  mode text not null default 'web' check (mode in ('web','modul')),
  query text not null, answer text, sources jsonb not null default '[]',
  created_at timestamptz not null default now()
);

-- Indeks
create index if not exists idx_modules_user on public.modules (user_id, created_at desc);
create index if not exists idx_questions_quiz on public.questions (quiz_id);
create index if not exists idx_flashcards_due on public.flashcards (user_id, due_at);
create index if not exists idx_schedules_start on public.schedules (user_id, starts_at);
create index if not exists idx_pomodoro_user on public.pomodoro_sessions (user_id, started_at desc);
create index if not exists idx_osce_items_station on public.osce_items (station_id, position);
create index if not exists idx_osce_attempts_user on public.osce_attempts (user_id, created_at desc);

-- RLS: setiap tabel hanya bisa diakses pemiliknya
do $$
declare t text;
begin
  foreach t in array array[
    'courses','modules','summaries','animations','quizzes','questions',
    'quiz_attempts','flashcards','schedules','pomodoro_sessions',
    'osce_stations','osce_items','osce_attempts','osce_attempt_items','search_history'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', 'own_' || t, t);
    execute format('create policy %I on public.%I for all using (user_id = auth.uid()) with check (user_id = auth.uid())', 'own_' || t, t);
  end loop;
end $$;

-- Storage: bucket privat, tiap pengguna hanya akses folder miliknya ({user_id}/...)
insert into storage.buckets (id, name, public) values ('modules', 'modules', false)
  on conflict (id) do nothing;
drop policy if exists "modules_own_files" on storage.objects;
create policy "modules_own_files" on storage.objects for all to authenticated
  using (bucket_id = 'modules' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'modules' and (storage.foldername(name))[1] = auth.uid()::text);`;
