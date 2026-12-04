-- Rollback for migration 001. Restores slack_user_id / slack_user_name and drops the platform columns.
-- Only safe while every row is still from Slack: with several platforms, dropping platform creates duplicate IDs
-- and the final unique constraint fails. Runs in one transaction.

begin;

drop index if exists points_ledger_platform_user_id_idx;
alter table "points-ledger" rename column user_id to slack_user_id;
alter table "points-ledger" drop column platform;

alter table "user" drop constraint if exists user_platform_user_id_key;
alter table "user" rename column username to slack_user_name;
alter table "user" rename column user_id to slack_user_id;
alter table "user" drop column platform;
alter table "user" add constraint user_slack_user_id_key unique (slack_user_id);

commit;
