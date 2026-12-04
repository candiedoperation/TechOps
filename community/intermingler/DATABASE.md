# Database Reference

The bot stores data in Supabase (PostgreSQL). This document lists the tables, and the **indexes, constraints and
foreign keys** the code relies on, so anyone changing the schema knows what is required and why.

Each item has a status:

- **Applied** - created by [`migrations/001_neutral_chat_identity.sql`](./migrations/001_neutral_chat_identity.sql).
- **Required, verify** - the code depends on it, but it was not created by a migration in this repo. Check it exists.
- **Recommended, not applied** - not needed for correctness today; the SQL to add it is below.

## Identity model

A user is identified by **`(platform, user_id)`**, never by `user_id` alone. `platform` is the value returned by
`ChatPlatform.platform_name` (for example `slack`), and `user_id` is that platform's own ID. The same `user_id` on two
platforms is two different users. `username` is a cached display name and must never be used as a key.

## Tables

### `user`

| Column | Type | Notes |
|---|---|---|
| `id` | `bigint` identity | Surrogate primary key. Added by migration 001 only if the table had no primary key left. |
| `platform` | `text` | Chat platform, for example `slack`. |
| `user_id` | `text` | The platform's ID for the user. |
| `username` | `text` | Cached display handle; changes over time. |
| `points` | `integer` | Current total. |
| `updated_at` | `timestamptz` | Set by `UserRepo.update_points`. |

### `points-ledger`

Append-only audit trail. Rows are only ever inserted.

| Column | Type | Notes |
|---|---|---|
| `platform` | `text` | Chat platform of the affected user. |
| `user_id` | `text` | The platform's ID of the affected user. |
| `points_updated` | `integer` | Size of the change (the value set, for `set`). |
| `action` | `text` | `increment`, `decrement` or `set`. |
| `reason` | `text` | Why the points changed. |
| `created_at` | `timestamptz` | When the entry was created. |

## Constraints

| # | Table | Constraint | Status | Why it matters |
|---|---|---|---|---|
| 1 | `user` | Primary key (`id`) | Applied if none existed; otherwise **Required, verify** | Every table needs a stable row identity. |
| 2 | `user` | `UNIQUE (platform, user_id)` named `user_platform_user_id_key` | **Applied** | Enforces "one row per person per platform". `create_user` relies on it: a duplicate raises SQLSTATE `23505`, which becomes `UserAlreadyExistsException`. It is also the target the foreign key below points at, and its index serves every user lookup. |
| 3 | `user` | `platform` `NOT NULL` | **Applied** | A row without a platform cannot be identified. |
| 4 | `user` | `user_id` `NOT NULL` | **Required, verify** | Part of the identity; a null would bypass the unique constraint (nulls are never equal). |
| 5 | `user` | `points` `NOT NULL DEFAULT 0` | **Required, verify** | The model assumes an integer is always present. |
| 6 | `points-ledger` | `platform` `NOT NULL` | **Applied** | Needed to tell whose entry it is. |
| 7 | `points-ledger` | `user_id`, `points_updated`, `action`, `reason` `NOT NULL` | **Required, verify** | An audit entry with missing fields is useless. |
| 8 | `points-ledger` | `CHECK (action IN ('increment','decrement','set'))` | Recommended, not applied | Mirrors the `Literal` type in `PointLedgerModel.py` so bad data cannot be written by other tools. |
| 9 | `user` | `CHECK (points >= 0)` | Recommended, not applied | Only add this if negative scores must never happen; `decrement` entries could otherwise push a user below zero. |

`platform` deliberately has **no** `CHECK` constraint, so adding a new platform needs no migration. The trade-off is that a
typo (`Slack` instead of `slack`) silently creates a separate set of users, so always take the value from
`ChatPlatform.platform_name`.

## Foreign keys

| # | From | To | Status |
|---|---|---|---|
| 1 | `points-ledger (platform, user_id)` | `user (platform, user_id)` | **Recommended, not applied** |

Migration 001 does **not** create this foreign key because existing ledger rows may reference users that no longer
exist, which would make the migration fail. Check for orphans first, then add it:

```sql
select l.platform, l.user_id
from "points-ledger" l
left join "user" u on u.platform = l.platform and u.user_id = l.user_id
where u.user_id is null
group by l.platform, l.user_id;
```

If that returns no rows:

```sql
alter table "points-ledger"
    add constraint points_ledger_user_fkey
    foreign key (platform, user_id)
    references "user" (platform, user_id)
    on update cascade
    on delete restrict;
```

Choices made here:

- **`ON DELETE RESTRICT`** keeps the ledger as a permanent audit trail: a user with ledger entries cannot be deleted. The
  code already handles this: `UserRepo.delete_user` raises `ForeignKeyViolationException` (SQLSTATE `23503`) in that case.
  Use `CASCADE` only if losing a user's history on deletion is acceptable.
- **`ON UPDATE CASCADE`** lets a user's `(platform, user_id)` be corrected without breaking their history.
- The referenced columns must be unique, which constraint #2 above guarantees.
- With this key in place, `LedgerRepo.add_entry` raises `ForeignKeyViolationException` if the user does not exist yet, so
  always register the user before writing to the ledger (`register_user` already does).

## Indexes

| # | Table | Index | Status | Query it serves |
|---|---|---|---|---|
| 1 | `user` | Unique index on `(platform, user_id)` (created automatically by constraint #2) | **Applied** | `get_user`, `update_points`, `delete_user`, and the foreign key lookup. |
| 2 | `user` | `(platform, points DESC)` | Recommended, not applied | `get_top`: filters by platform, sorts by points, takes the first N. Without it the database sorts every user of the platform on each leaderboard request. Matters once a platform has thousands of users. |
| 3 | `points-ledger` | `points_ledger_platform_user_id_idx` on `(platform, user_id)` | **Applied** | Looking up one user's history, and the foreign key's checks when a user is updated or deleted (otherwise each one scans the whole ledger). |

Add the leaderboard index with:

```sql
create index user_platform_points_idx on "user" (platform, points desc);
```

No other indexes are needed for the current queries. `points-ledger` is only inserted into today, and the
primary key and unique constraint already cover the rest.

## Applying and reverting

1. Take a backup of both tables.
2. Run `migrations/001_neutral_chat_identity.sql`, then deploy the matching application code immediately: the old
   code fails once the columns are renamed, and the new code fails before they are.
3. Optionally add the recommended items above, verifying data first.

`migrations/001_neutral_chat_identity.rollback.sql` reverses migration 001. It only works while every row is still
`slack`, because dropping `platform` would otherwise create duplicate IDs.
