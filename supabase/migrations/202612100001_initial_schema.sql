-- EduSmart AI: multi-tenant schema. Apply with `supabase db push`.
create extension if not exists pgcrypto;

create type public.school_role as enum ('school_admin', 'teacher', 'viewer');

create table public.schools (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 2 and 160),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

create table public.school_members (
  school_id uuid not null references public.schools(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.school_role not null default 'viewer',
  created_at timestamptz not null default now(),
  primary key (school_id, user_id)
);

create table public.classes (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  name text not null,
  section text not null default 'A',
  academic_year text not null default '2026-27',
  created_at timestamptz not null default now(),
  unique (school_id, name, section, academic_year),
  unique (id, school_id)
);

create table public.students (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  class_id uuid,
  admission_no text,
  full_name text not null check (char_length(trim(full_name)) between 1 and 160),
  date_of_birth date,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, school_id),
  foreign key (class_id, school_id) references public.classes(id, school_id) on delete restrict
);

create unique index students_admission_unique on public.students(school_id, admission_no) where admission_no is not null;

create table public.subjects (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now(),
  unique (id, school_id),
  unique (school_id, name)
);

create table public.topics (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  subject_id uuid not null,
  name text not null,
  grade_level text,
  created_at timestamptz not null default now(),
  unique (id, school_id),
  foreign key (subject_id, school_id) references public.subjects(id, school_id) on delete cascade
);

create table public.assessments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  class_id uuid,
  title text not null,
  assessment_date date not null default current_date,
  assessment_type text not null default 'class_test',
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  unique (id, school_id),
  foreign key (class_id, school_id) references public.classes(id, school_id) on delete restrict
);

create table public.student_scores (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  student_id uuid not null,
  topic_id uuid not null,
  assessment_id uuid,
  assessment_label text not null default 'Class assessment',
  marks_obtained numeric(8,2) not null check (marks_obtained >= 0),
  max_marks numeric(8,2) not null check (max_marks > 0 and marks_obtained <= max_marks),
  recorded_by uuid not null default auth.uid() references auth.users(id),
  recorded_at timestamptz not null default now(),
  foreign key (student_id, school_id) references public.students(id, school_id) on delete cascade,
  foreign key (topic_id, school_id) references public.topics(id, school_id) on delete cascade,
  foreign key (assessment_id, school_id) references public.assessments(id, school_id) on delete restrict
);

create table public.learning_gaps (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  student_id uuid not null,
  topic_id uuid not null,
  status text not null default 'identified' check (status in ('identified','in_progress','resolved','dismissed')),
  evidence_summary text not null,
  identified_by uuid not null default auth.uid() references auth.users(id),
  reviewed_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (student_id, school_id) references public.students(id, school_id) on delete cascade,
  foreign key (topic_id, school_id) references public.topics(id, school_id) on delete cascade
);

create table public.recommendations (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  student_id uuid not null,
  topic_id uuid not null,
  learning_gap_id uuid references public.learning_gaps(id) on delete set null,
  provider text not null default 'gemini',
  recommendation text not null,
  teacher_reviewed boolean not null default false,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (student_id, school_id) references public.students(id, school_id) on delete cascade,
  foreign key (topic_id, school_id) references public.topics(id, school_id) on delete cascade
);

create index students_school_class_idx on public.students(school_id, class_id);
create index scores_school_student_idx on public.student_scores(school_id, student_id);
create index scores_school_topic_idx on public.student_scores(school_id, topic_id);
create index topics_school_subject_idx on public.topics(school_id, subject_id);
create index gaps_school_student_idx on public.learning_gaps(school_id, student_id);

-- Membership helpers use SECURITY DEFINER to avoid recursive RLS on school_members.
create or replace function public.is_school_member(p_school_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.school_members m where m.school_id = p_school_id and m.user_id = auth.uid()) $$;

create or replace function public.has_school_role(p_school_id uuid, p_roles public.school_role[])
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.school_members m where m.school_id = p_school_id and m.user_id = auth.uid() and m.role = any(p_roles)) $$;

revoke all on function public.is_school_member(uuid) from public;
revoke all on function public.has_school_role(uuid, public.school_role[]) from public;
grant execute on function public.is_school_member(uuid) to authenticated;
grant execute on function public.has_school_role(uuid, public.school_role[]) to authenticated;

-- Atomic tenant creation: creator becomes the first school administrator.
create or replace function public.create_school(p_name text)
returns uuid language plpgsql security definer set search_path = public
as $$
declare v_school_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if p_name is null or char_length(trim(p_name)) < 2 or char_length(trim(p_name)) > 160 then
    raise exception 'School name must be between 2 and 160 characters';
  end if;
  insert into public.schools(name, created_by) values (trim(p_name), auth.uid()) returning id into v_school_id;
  insert into public.school_members(school_id, user_id, role) values (v_school_id, auth.uid(), 'school_admin');
  return v_school_id;
end $$;
revoke all on function public.create_school(text) from public;
grant execute on function public.create_school(text) to authenticated;

alter table public.schools enable row level security;
alter table public.school_members enable row level security;
alter table public.classes enable row level security;
alter table public.students enable row level security;
alter table public.subjects enable row level security;
alter table public.topics enable row level security;
alter table public.assessments enable row level security;
alter table public.student_scores enable row level security;
alter table public.learning_gaps enable row level security;
alter table public.recommendations enable row level security;

create policy "members can view their schools" on public.schools for select to authenticated using (public.is_school_member(id));
create policy "admins update their school" on public.schools for update to authenticated using (public.has_school_role(id, array['school_admin']::public.school_role[])) with check (public.has_school_role(id, array['school_admin']::public.school_role[]));

create policy "members view school membership" on public.school_members for select to authenticated using (public.is_school_member(school_id));
create policy "admins manage school membership" on public.school_members for all to authenticated using (public.has_school_role(school_id, array['school_admin']::public.school_role[])) with check (public.has_school_role(school_id, array['school_admin']::public.school_role[]));

-- Shared policy pattern: members read; admins and teachers write; viewers are read-only.
create policy "classes member read" on public.classes for select to authenticated using (public.is_school_member(school_id));
create policy "classes staff insert" on public.classes for insert to authenticated with check (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[]));
create policy "classes staff update" on public.classes for update to authenticated using (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[])) with check (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[]));
create policy "classes admins delete" on public.classes for delete to authenticated using (public.has_school_role(school_id, array['school_admin']::public.school_role[]));

create policy "students member read" on public.students for select to authenticated using (public.is_school_member(school_id));
create policy "students staff insert" on public.students for insert to authenticated with check (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[]));
create policy "students staff update" on public.students for update to authenticated using (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[])) with check (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[]));
create policy "students admins delete" on public.students for delete to authenticated using (public.has_school_role(school_id, array['school_admin']::public.school_role[]));

create policy "subjects member read" on public.subjects for select to authenticated using (public.is_school_member(school_id));
create policy "subjects staff insert" on public.subjects for insert to authenticated with check (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[]));
create policy "subjects staff update" on public.subjects for update to authenticated using (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[])) with check (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[]));
create policy "subjects admins delete" on public.subjects for delete to authenticated using (public.has_school_role(school_id, array['school_admin']::public.school_role[]));

create policy "topics member read" on public.topics for select to authenticated using (public.is_school_member(school_id));
create policy "topics staff insert" on public.topics for insert to authenticated with check (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[]));
create policy "topics staff update" on public.topics for update to authenticated using (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[])) with check (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[]));
create policy "topics admins delete" on public.topics for delete to authenticated using (public.has_school_role(school_id, array['school_admin']::public.school_role[]));

create policy "assessments member read" on public.assessments for select to authenticated using (public.is_school_member(school_id));
create policy "assessments staff insert" on public.assessments for insert to authenticated with check (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[]));
create policy "assessments staff update" on public.assessments for update to authenticated using (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[])) with check (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[]));
create policy "assessments admins delete" on public.assessments for delete to authenticated using (public.has_school_role(school_id, array['school_admin']::public.school_role[]));

create policy "scores member read" on public.student_scores for select to authenticated using (public.is_school_member(school_id));
create policy "scores staff insert" on public.student_scores for insert to authenticated with check (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[]));
create policy "scores staff update" on public.student_scores for update to authenticated using (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[])) with check (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[]));
create policy "scores admins delete" on public.student_scores for delete to authenticated using (public.has_school_role(school_id, array['school_admin']::public.school_role[]));

create policy "gaps member read" on public.learning_gaps for select to authenticated using (public.is_school_member(school_id));
create policy "gaps staff insert" on public.learning_gaps for insert to authenticated with check (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[]));
create policy "gaps staff update" on public.learning_gaps for update to authenticated using (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[])) with check (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[]));
create policy "gaps admins delete" on public.learning_gaps for delete to authenticated using (public.has_school_role(school_id, array['school_admin']::public.school_role[]));

create policy "recommendations member read" on public.recommendations for select to authenticated using (public.is_school_member(school_id));
create policy "recommendations staff insert" on public.recommendations for insert to authenticated with check (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[]));
create policy "recommendations staff update" on public.recommendations for update to authenticated using (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[])) with check (public.has_school_role(school_id, array['school_admin','teacher']::public.school_role[]));
create policy "recommendations admins delete" on public.recommendations for delete to authenticated using (public.has_school_role(school_id, array['school_admin']::public.school_role[]));

-- SQL privileges allow PostgREST requests to reach tables; RLS policies above
-- still decide which rows each authenticated user may read or change.
grant select, insert, update, delete on public.schools to authenticated;
grant select, insert, update, delete on public.school_members to authenticated;
grant select, insert, update, delete on public.classes to authenticated;
grant select, insert, update, delete on public.students to authenticated;
grant select, insert, update, delete on public.subjects to authenticated;
grant select, insert, update, delete on public.topics to authenticated;
grant select, insert, update, delete on public.assessments to authenticated;
grant select, insert, update, delete on public.student_scores to authenticated;
grant select, insert, update, delete on public.learning_gaps to authenticated;
grant select, insert, update, delete on public.recommendations to authenticated;

-- Starter curriculum for Grade 2 can be inserted by the school admin/teacher from the UI.
