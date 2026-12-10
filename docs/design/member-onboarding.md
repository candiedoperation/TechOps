# Member onboarding

After accepting an invitation and creating an account, members sign in to
`/welcome`. This introduces App Dev Club and People Portal, explains where to
find their team, and shows published team and subteam checklists. Guidance stays
accessible under **Getting started**. The portal remains accessible throughout.

Existing members are sent to welcome from the home page only when they have
pending assigned steps. Visiting welcome does not enroll a preexisting member
in the club introduction: **Start club introduction** is an explicit opt-in.
Hiring an existing member and manually adding a member record a team enrollment;
they do not replay club orientation. Both acceptance email paths explain the
next steps. No additional emails or reminders are sent by this feature.

## Templates and progress

Mongo owns three additive collections; existing Authentik identities, groups,
permissions and invitation formats are unchanged:

- `OnboardingTemplate`: one versioned draft and current published guide per
  Authentik group PK, including root teams and optional subteam supplements.
- `OnboardingAssignment`: unique `(userPk, scope)` snapshot, published revision,
  ordered stable step IDs and completed IDs. `club` is a separate scope.
- `OnboardingEnrollment`: durable intent created before an external membership
  or account write. Existing members use a stable user PK; an invite initially
  uses its ID and email. Once a verified live user has that destination
  membership, the intent binds to their PK and removes the email.

Intent alone grants no access. A failed directory operation leaves recoverable
intent, but the member cannot see the guide until Authentik reports membership.
This covers failures between creating an account, processing its avatar and
finishing setup. Enrollment writes fail before account/membership mutation when
Mongo is unavailable. The existing account-create/password-set operation is
still not a distributed transaction; this feature does not claim to repair it.

Unique indexes are initialized before enrollment, template creation and assignment
upserts. Duplicate enrollment/read retries do not reset progress. Completion uses
atomic `$addToSet`, preserving concurrent completions from different devices.
No passwords or setup credentials are persisted by this feature. The existing
pre-account wizard still holds its form state in memory; resumable progress begins
after account setup and authentication.

A new assignment receives the latest published guide. Existing assignments keep
their complete snapshot when an editor changes, deletes or reorders draft steps.
Publishing checks the saved draft's version, so concurrent editors get a conflict
rather than silently overwriting one another. Saving a draft never publishes it.
New templates begin empty and require at least one valid step before publication.
The UI supports plain text, optional resource links, ordering and draft preview.
Raw HTML is not rendered. Per-step links allow http(s) and absolute portal paths.

When no team guide exists, welcome links to the team and tells members to ask
their lead. A first publication becomes available to enrolled members on their
next welcome/home load. After a member has an assignment, further publications
do not change it. Removing or archiving a membership hides its guides immediately;
rejoining resumes the original assignment rather than resetting it.

## Authorization

All endpoints require OIDC. User PK comes exclusively from the session; the API
has no member ID parameter for progress. Reads, completions and editor operations
check current account and group data in Authentik instead of relying on cached
OIDC group claims. Archived roots also suppress subteam guides. Directory errors
fail closed. The public invite endpoint never returns guide content.

Root-team owners, live superusers and members delegated `corp:onboardingmgmt`
can edit/publish guides for that hierarchy. Delegation uses the existing bindle
definition and effective-permission evaluator. Recruitment/member management
permission alone does not confer editing rights. Archived subteams cannot grant
onboarding delegation. Editors can enter through **Edit onboarding** on a team
page or select a subteam under **Edit a subteam's onboarding**. An unauthorized
viewer receives an error and no draft content.

Writes reject cross-site fetches and mismatched Origin headers against
`PEOPLEPORTAL_WEBUI_ORIGIN`, falling back to `PEOPLEPORTAL_BASE_URL`. Configure
the explicit UI origin when the frontend and OIDC callback use different ports. Requests without browser Origin headers still
require a valid authenticated session.

## Rollout and verification

This is a local implementation, not a production migration or deployment. No
existing member is automatically assigned club orientation. Newly accepted or
added members are enrolled; existing members can opt in. Team guides should be
written and reviewed by their leads before publication. The general introduction
points members to their lead for actual development rules rather than defining
new club policies.

Run builds and tests through the Nx wrapper using Node 22 or newer:

```sh
npm exec -- node .nx/nxw.js run-many -t build,test -p pplserver,pplui
```

Server integration tests use isolated MongoDB and a simulated directory. They
cover both membership entry points, recovery intent, old-member opt-in, root and
subteam composition, frozen revisions, draft conflicts, concurrent completion,
removed/archived membership, delegation and cross-team restrictions, hostile
links and generated HTTP routes. UI tests cover resume, failed writes, explicit
opt-in, landing routing and save-before-publish behavior. Browser verification
uses synthetic API fixtures; live Authentik, Slack and email delivery remain a
separate deployment check. Do not point test servers at production data.

Out of scope: reminder emails, automatic external-tool provisioning, mandatory
portal lockout, quizzes, analytics and a general-purpose workflow builder.

Verified locally on 12 November 2026: Node 22.23.1, both Nx builds, all 169
server tests (including 21 onboarding integration tests), all 39 UI tests
(including 10 onboarding tests), and the pinned Prettier 3.9.10 full-source check
passed. Chromium fixture checks verified reload/resume, draft save/publication,
and welcome/editor layouts at a 390-pixel CSS viewport. The viewport check uses
an iframe, not a physical phone. No live authentication, provisioning or email
operations were exercised. Existing bundle-size, sidebar duplicate-key and
Lexical import warnings remain outside this change.
