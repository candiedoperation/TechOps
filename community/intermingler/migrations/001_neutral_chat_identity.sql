-- Migration 001: make user identity platform-neutral.
-- Turns slack_user_id / slack_user_name into user_id / username plus a platform column.
-- Runs in one transaction: if any step fails, nothing is changed.
-- Back up both tables first. See DATABASE.md for the full list of indexes, constraints and foreign keys.

begin;

-- Existing rows all came from Slack, so the column is added with a 'slack' default (which backfills them),
-- then the default is dropped so future inserts must state the platform explicitly.
alter table "user" add column platform text not null default 'slack';
alter table "user" alter column platform drop default;
alter table "user" rename column slack_user_id to user_id;
alter table "user" rename column slack_user_name to username;

do $$
declare
    existing record;
begin
    -- Drop any primary key or unique constraint that covers ONLY user_id. Left in place it would stop the same
    -- ID from existing on two platforms. conkey lists the constrained column numbers; comparing it to the
    -- user_id column number matches single-column constraints only.
    for existing in
        select c.conname
        from pg_constraint c
        where c.conrelid = '"user"'::regclass
          and c.contype in ('p', 'u')
          and c.conkey = array[(
              select a.attnum
              from pg_attribute a
              where a.attrelid = c.conrelid and a.attname = 'user_id'
          )]
    loop
        execute format('alter table "user" drop constraint %I', existing.conname);
    end loop;

    -- If user_id was the primary key, the table is now without one; give it a surrogate key.
    if not exists (
        select 1 from pg_constraint where conrelid = '"user"'::regclass and contype = 'p'
    ) then
        alter table "user" add column id bigint generated always as identity primary key;
    end if;
end $$;

-- The new identity rule: one row per person per platform. Also the foreign-key target and lookup index.
alter table "user" add constraint user_platform_user_id_key unique (platform, user_id);

alter table "points-ledger" add column platform text not null default 'slack';
alter table "points-ledger" alter column platform drop default;
alter table "points-ledger" rename column slack_user_id to user_id;

-- Speeds up per-user history lookups and keeps foreign-key checks on this table from scanning it fully.
create index points_ledger_platform_user_id_idx on "points-ledger" (platform, user_id);

commit;
