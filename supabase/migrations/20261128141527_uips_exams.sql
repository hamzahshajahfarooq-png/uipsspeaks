begin;

create table uips.exams (
    id uuid primary key default gen_random_uuid(),
    academic_year_id uuid not null references uips.academic_years(id),
    title text not null check (length(btrim(title)) > 0),
    subject text not null check (subject in ('English', 'Arabic')),
    instructions text not null default '',
    prompt text not null default '',
    state text not null default 'draft' check (state in ('draft', 'scheduled', 'closed')),
    opens_at timestamptz not null,
    closes_at timestamptz not null check (closes_at > opens_at),
    min_seconds integer not null default 120 check (min_seconds between 1 and 600),
    max_seconds integer not null default 240 check (max_seconds between min_seconds and 600),
    max_mark numeric(8,2) not null check (max_mark > 0),
    max_bytes integer not null default 5000000 check (max_bytes between 1 and 6000000),
    teacher_retakes boolean not null default false
);

create table uips.exam_sections (
    exam_id uuid not null references uips.exams(id),
    section_id uuid not null references uips.sections(id),
    primary key (exam_id, section_id)
);

create table uips.exam_roster (
    id uuid primary key default gen_random_uuid(),
    exam_id uuid not null references uips.exams(id),
    section_id uuid not null,
    student_id uuid not null references uips.students(id),
    student_number text not null,
    student_name text not null,
    grade_label text not null,
    section_label text not null,
    unique (exam_id, student_id),
    foreign key (exam_id, section_id) references uips.exam_sections(exam_id, section_id)
);

create index exam_roster_section on uips.exam_roster(exam_id, section_id);

create table uips.access_codes (
    code_hash bytea primary key check (octet_length(code_hash) = 32),
    roster_id uuid not null references uips.exam_roster(id),
    expires_at timestamptz not null,
    revoked_at timestamptz
);

create index access_codes_roster on uips.access_codes(roster_id);

create table uips.attempts (
    id uuid primary key default gen_random_uuid(),
    roster_id uuid not null references uips.exam_roster(id),
    attempt_number integer not null check (attempt_number > 0),
    session_hash bytea unique check (octet_length(session_hash) = 32),
    started_at timestamptz,
    deadline timestamptz check (deadline > started_at),
    submitted_at timestamptz,
    object_path text unique,
    duration_ms integer check (duration_ms > 0),
    mime_type text check (mime_type in ('audio/webm', 'audio/mp4', 'audio/ogg')),
    bytes integer check (bytes > 0),
    official boolean not null default false check (not official or submitted_at is not null),
    unique (roster_id, attempt_number),
    check ((submitted_at is null) or (
        started_at is not null and deadline is not null and
        submitted_at between started_at and deadline and object_path is not null and
        duration_ms is not null and mime_type is not null and bytes is not null
    ))
);

create unique index attempts_one_official on uips.attempts(roster_id) where official;
create unique index attempts_one_pending on uips.attempts(roster_id) where submitted_at is null;

create table uips.marks (
    attempt_id uuid primary key references uips.attempts(id),
    marker_id uuid not null references uips.staff(user_id),
    mark numeric(8,2) not null check (mark >= 0 and mark <= maximum),
    maximum numeric(8,2) not null check (maximum > 0),
    feedback text not null default '',
    rubric_scores jsonb,
    updated_at timestamptz not null default now(),
    finalized_at timestamptz
);

create table uips.audit_log (
    id bigint generated always as identity primary key,
    actor_id uuid not null references uips.staff(user_id),
    action text not null,
    entity_id uuid,
    occurred_at timestamptz not null default now(),
    details jsonb not null default '{}'::jsonb
);

alter table uips.exams enable row level security;
alter table uips.exam_sections enable row level security;
alter table uips.exam_roster enable row level security;
alter table uips.access_codes enable row level security;
alter table uips.attempts enable row level security;
alter table uips.marks enable row level security;
alter table uips.audit_log enable row level security;

grant select, insert, update on
    uips.exams, uips.exam_sections, uips.exam_roster, uips.access_codes, uips.attempts, uips.marks
to service_role;
grant select, insert on uips.audit_log to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('uips-speaking-recordings', 'uips-speaking-recordings', false, 6000000,
        array['audio/webm', 'audio/mp4', 'audio/ogg']);

commit;
