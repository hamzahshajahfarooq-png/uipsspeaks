begin;

create schema uips;
revoke all on schema uips from public, anon, authenticated;
grant usage on schema uips to service_role;

create table uips.staff (
    user_id uuid primary key references auth.users(id),
    teacher_id text unique,
    full_name text not null check (length(btrim(full_name)) > 0),
    school_email text not null unique check (school_email = lower(btrim(school_email))),
    role text not null check (role in ('administrator', 'teacher')),
    active boolean not null default true
);

create table uips.academic_years (
    id uuid primary key default gen_random_uuid(),
    label text not null unique check (length(btrim(label)) > 0),
    starts_on date,
    ends_on date,
    check (ends_on >= starts_on)
);

create table uips.grades (
    id uuid primary key default gen_random_uuid(),
    label text not null unique check (length(btrim(label)) > 0),
    sort_order integer not null
);

create table uips.sections (
    id uuid primary key default gen_random_uuid(),
    grade_id uuid not null references uips.grades(id),
    label text not null check (length(btrim(label)) > 0),
    unique (grade_id, label)
);

create table uips.students (
    id uuid primary key default gen_random_uuid(),
    student_id text not null unique check (length(btrim(student_id)) > 0),
    full_name text not null check (length(btrim(full_name)) > 0)
);

create table uips.enrollments (
    academic_year_id uuid not null references uips.academic_years(id),
    student_id uuid not null references uips.students(id),
    section_id uuid not null references uips.sections(id),
    primary key (academic_year_id, student_id)
);

create index enrollments_year_section on uips.enrollments (academic_year_id, section_id);

create table uips.teacher_roster (
    teacher_id text primary key check (length(btrim(teacher_id)) > 0),
    full_name text not null check (length(btrim(full_name)) > 0),
    school_email text not null unique check (school_email = lower(btrim(school_email)))
);

alter table uips.staff add foreign key (teacher_id) references uips.teacher_roster(teacher_id);

create table uips.teacher_assignments (
    teacher_id text not null references uips.teacher_roster(teacher_id),
    academic_year_id uuid not null references uips.academic_years(id),
    section_id uuid not null references uips.sections(id),
    subject text not null check (subject in ('English', 'Arabic')),
    primary key (teacher_id, academic_year_id, section_id, subject)
);

create index assignments_year_section_subject
    on uips.teacher_assignments (academic_year_id, section_id, subject);

alter table uips.staff enable row level security;
alter table uips.academic_years enable row level security;
alter table uips.grades enable row level security;
alter table uips.sections enable row level security;
alter table uips.students enable row level security;
alter table uips.enrollments enable row level security;
alter table uips.teacher_roster enable row level security;
alter table uips.teacher_assignments enable row level security;

grant select, insert, update on all tables in schema uips to service_role;

insert into uips.grades (label, sort_order)
select 'Grade ' || grade, grade
from generate_series(1, 8) as g(grade);

insert into uips.sections (grade_id, label)
select grades.id, 'Section ' || sections.letter
from uips.grades
cross join lateral unnest(
    case
        when grades.sort_order <= 3 then array['A', 'B', 'C']
        when grades.sort_order in (4, 6) then array['A', 'B']
        else array['A']
    end
) as sections(letter);

commit;
