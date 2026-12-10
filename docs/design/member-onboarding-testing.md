# Testing member onboarding locally

Open your dedicated onboarding VS Code Remote-SSH workspace rather than the
workspace for another branch. Only run one People Portal stack at a time. The
onboarding workspace starts the onboarding branch and creates the local fixture
set if it is missing. It preserves test progress on subsequent starts.

If automatic tasks are disabled, run **Tasks: Run Task > Bring up onboarding**.
Wait for the API and UI readiness messages. Open http://localhost:5173. Keep
5173 (UI), 3000 (API/OIDC callback) and 9000 (Authentik) forwarded to the same
local port numbers on your computer. The API redirects UI navigation on port
3000 back to port 5173 in this local configuration, including after sign-in. In VS Code's Ports panel, correct a port
that was forwarded to an alternate number. Avoid another local app occupying
those ports. Keep the forwarded ports private.

The local launcher reads an existing development environment file via
`PEOPLEPORTAL_DEV_ENV_FILE`; it does not copy its credentials into the branch.
It sets `PEOPLEPORTAL_WEBUI_ORIGIN=http://localhost:5173`, while preserving the
existing callback origin. It intercepts emails and replaces the Slack bot token
with an inert local placeholder. It refuses nonlocal identity/database endpoints.

Open the local `onboarding-test-logins.json` file outside the checkout for the
fixture password. It is not committed or printed. Use a separate browser profile
for each role or log out of both the portal and Authentik between accounts.
A second tab in the same profile shares the same sign-in session.

## First check: new member

Sign in as `seed-onboarding-new`, starting at `/` rather than `/welcome` to
exercise the home-page redirect. Expect the club introduction, Onboarding Lab
team guide, and the Lab members setup supplement. Complete one step, reload,
then open a second browser tab. The completed step and next step should remain.
Open a resource and return to the checklist. Finish the guides and check the
final next-action message. Home should now open the directory. **Getting
started** must still reopen the completed guides.

This fixture begins after account/password setup. It does not fake Slack
membership or verify delivery of the acceptance email. The existing invite
wizard still requires a real Slack membership; that end-to-end path needs an
appropriate integration environment.

## Team lead and publishing

Sign in as `seed-onboarding-lead`. Open **Teams > Onboarding Lab > Edit
onboarding**. Add a step, change its text/link, move it, preview it and save the
draft. Check from an already assigned member that their guide is unchanged.
Publish, then check the member again: their assigned revision and completions
must remain unchanged. A member starting this team's guide for the first time
receives the new revision. The **Lab members** subteam has its own supplemental
guide, editable through **Edit a subteam's onboarding**.

For a clean first-assignment test after publishing, run **Tasks: Run Task >
Restart new-member onboarding (keep published guides)**. This clears only the
new-member fixture's checklist progress and reassigns the current published
guides. Sign back in as `seed-onboarding-new` to see the new revision. The
returning member should still see its older assigned revision. A full fixture
reset also restores the original templates, so use the restart task for this test.

To test concurrent editing, open the editor in two tabs. Save in one, then save
in the other without reloading. The second should report a conflict and preserve
its unsaved text. Reload before continuing. An invalid link such as
`javascript:alert(1)` must fail validation rather than publish.

## Existing member joining another team

Sign in as `seed-onboarding-returning`. The club introduction is already
complete and the first Lab team step is complete; verify that state survives a
reload. As the lead, open **Onboarding Second Team > Add Members** and add this
member to **Second team members**. Return to the returning member's home page.
The second team's guide should appear, while the completed club steps stay
complete. Completing it must not change the first team's progress.

Remove this fixture from the second team, then reload its welcome page. The
second team's private guide must disappear. If you saved its scope/step request,
attempting completion afterward should return 403. Rejoining resumes the
original assignment. Avoid using Archive Team on unrelated existing fixtures;
archive checks are covered by isolated automated integration tests.

## Permissions

`seed-onboarding-editor` is a delegated editor for the Lab hierarchy through
`corp:onboardingmgmt`, without ownership. It should edit root and subteam guides.

`seed-onboarding-outsider` belongs only to the second team. Its welcome page
must not reveal Lab content, and opening the copied Lab editor URL must show an
access error without exposing the draft. Editing and completion endpoints must
also reject unassigned steps or another team's scope. Root-team owners can edit
their own hierarchy; ordinary membership alone must not grant that ability.

## Reset and automated checks

Run **Tasks: Run Task > Reset onboarding fixtures** in the onboarding workspace
while the local containers are up. This restores the five marked test users,
their memberships, the marked test teams, baseline published guides and test
progress. It does not delete unrelated users, teams or their onboarding records.
Log out and sign in again after resetting to refresh any browser identity state.

Without the prepared workspace, run from the repository root with Node 22+ and
`PEOPLEPORTAL_DEV_ENV_FILE` pointing to your local development environment:

```sh
npm exec -- node scripts/local-onboarding.mjs run pplserver:seed-onboarding
npm exec -- node scripts/local-onboarding.mjs run pplserver:reset-onboarding
npm exec -- node scripts/local-onboarding.mjs run pplserver:restart-new-member-onboarding
npm exec -- node .nx/nxw.js run-many -t build,test -p pplserver,pplui
```

The local seed touches only local Authentik and MongoDB. It creates fixtures
through the directory API and uses the real onboarding service for publication,
enrollment and progress; it intentionally bypasses the invite wizard because
Slack is not available locally. Real OIDC authentication and email integration still need a separate check.

Stop the bringup terminal with Ctrl+C, or close the workspace, to stop its
servers and containers. Persistent terminal sessions are disabled. Resetting
fixtures is separate from stopping the environment.
