/**
 * Member portfolio (#150). The public endpoint needs no sign-in, so the tests
 * that matter most are the privacy ones: members are private until they opt
 * in, a private member looks exactly like a missing one, and nothing beyond
 * the whitelisted fields ever leaves the server. Then role history, awards,
 * the member-written section and share-preview tags.
 */
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { PortfolioController } = require("../../dist/controllers/PortfolioController.js");
const { OrgController } = require("../../dist/controllers/OrgController.js");
const {
  AuthentikClientError,
  AuthentikClientErrorType,
} = require("../../dist/clients/AuthentikClient/models.js");
const {
  buildPublicPortfolio,
  normalizePortfolioSettings,
  applyPortfolioSettingsUpdate,
  makeAward,
  normalizeProfileUrl,
} = require("../../dist/utils/portfolio.js");
const {
  buildShareMeta,
  escapeHtml,
  injectShareMeta,
  portfolioPageHandler,
} = require("../../dist/utils/portfolio-share.js");
const { loadPublicPortfolio } = require("../../dist/utils/portfolio-loader.js");

/* Fall 2026 is the current season */
const NOW = new Date("2026-12-03T12:00:00Z");

/* Private details that must never reach the public response. */
const PRIVATE_VALUES = [
  "ada@terpmail.umd.edu",
  "+1 301 555 0100",
  "Computer Science",
  "2027-05-20",
  "https://www.linkedin.com/in/ada-private",
  "sub-secret-subject",
];

const MEMBERSHIPS = [
  {
    pk: "pp-fa25",
    name: "peopleportal-fa25",
    parent: null,
    friendlyName: "People Portal",
    teamType: "PROJECT",
    seasonType: "FALL",
    seasonYear: 2025,
    description: "Internal tooling",
  },
  {
    pk: "pp-sp26-eng",
    name: "peopleportal-sp26-eng",
    parent: "pp-sp26",
    friendlyName: "Engineering",
    parentName: "peopleportal-sp26",
    parentFriendlyName: "People Portal",
    teamType: "PROJECT",
    seasonType: "SPRING",
    seasonYear: 2026,
    description: "Subteam",
  },
  {
    pk: "techops",
    name: "techops",
    parent: null,
    friendlyName: "Tech Ops",
    teamType: "SERVICE",
    seasonType: "ROLLING",
    seasonYear: 2024,
    description: "Service team",
  },
];

const HISTORY = [
  {
    id: "hist-1",
    teamPk: "tp-fa24",
    teamName: "Terp Planner",
    roleTitle: "Designer",
    teamType: "PROJECT",
    seasonType: "FALL",
    seasonYear: 2024,
    endedAt: "2024-12-15",
  },
  /* Repeats a current role: shown once, as the current one */
  {
    id: "hist-dup",
    teamPk: "pp-fa25",
    teamName: "People Portal",
    roleTitle: "Developer",
    teamType: "PROJECT",
    seasonType: "FALL",
    seasonYear: 2025,
    endedAt: "2025-10-01",
  },
];

const AWARDS = [
  {
    id: "award-1",
    title: "Best Demo",
    reason: "Shipped the portfolio page",
    awardedOn: "2026-04-30",
    teamPk: "pp-sp26",
    grantedByPk: 7,
    grantedAt: "2026-04-30T18:00:00.000Z",
  },
  {
    id: "award-2",
    title: "Mentor of the Season",
    awardedOn: "2025-12-10",
    teamPk: "pp-fa25",
    grantedByPk: 7,
    grantedAt: "2025-12-10T18:00:00.000Z",
  },
];

const PUBLIC = (extra = {}) => ({ isPublic: true, hiddenRoleIds: [], hiddenAwardIds: [], ...extra });

function makeUser({ portfolio, username = "ada", roleHistory, awards } = {}) {
  return {
    pk: 42,
    username,
    name: "Ada Lovelace",
    email: "ada@terpmail.umd.edu",
    active: true,
    is_superuser: false,
    memberSince: "2025-08-30",
    avatar: "https://authentik.invalid/gravatar",
    groups: ["pp-fa25", "pp-sp26-eng", "techops"],
    attributes: {
      major: "Computer Science",
      expectedGrad: "2027-05-20",
      phoneNumber: "+1 301 555 0100",
      linkedinUrl: "https://www.linkedin.com/in/ada-private",
      oidcSubject: "sub-secret-subject",
      roles: {
        "pp-fa25": "Developer",
        "pp-sp26-eng": "Tech Lead",
        techops: "Engineer",
        /* A role left over from a team the member was removed from */
        "gone-team": "Ghost Role",
      },
      ...(roleHistory === undefined ? {} : { roleHistory }),
      ...(awards === undefined ? {} : { awards }),
      ...(portfolio === undefined ? {} : { portfolio }),
    },
  };
}

/* A fake directory standing in for Authentik */
function fakeDirectory({ users = {}, lookupError, memberships = MEMBERSHIPS, groups = {} } = {}) {
  const calls = { updates: [], membershipLookups: 0 };
  const directory = {
    getUserInfoFromUsername: async (username) => {
      if (lookupError) throw lookupError;
      const user = users[username];
      if (!user) throw new AuthentikClientError(AuthentikClientErrorType.USER_NOT_FOUND);
      return user;
    },
    getUserInfoFromEmail: async (email) => {
      const user = Object.values(users).find((u) => u.email === email);
      if (!user) throw new AuthentikClientError(AuthentikClientErrorType.USERINFO_REQUEST_FAILED);
      return user;
    },
    getUserInfo: async (pk) => {
      const user = Object.values(users).find((u) => u.pk === pk);
      if (!user) throw new AuthentikClientError(AuthentikClientErrorType.USERINFO_REQUEST_FAILED);
      return user;
    },
    getGroupInfo: async (pk) => groups[pk],
    getTeamMembershipsForUsername: async () => {
      calls.membershipLookups += 1;
      return { memberships };
    },
    updateUserAttributes: async (pk, payload) => {
      calls.updates.push({ pk, payload });
      const user = Object.values(users).find((u) => u.pk === pk);
      if (user) user.attributes = { ...user.attributes, ...payload };
      return true;
    },
    removeGroupMember: async () => true,
  };
  return { directory, calls };
}

function controllerWith(options) {
  const { directory, calls } = fakeDirectory(options);
  const controller = new PortfolioController();
  controller.authentikClient = directory;
  return { controller, calls };
}

/* Captures the rejection so two of them can be compared field by field. */
async function rejectionOf(promise) {
  try {
    await promise;
  } catch (e) {
    return { status: e.status, message: e.message, name: e.name };
  }
  assert.fail("expected the request to be rejected");
}

/* ── Privacy ─────────────────────────────────────────────────────────── */

test("an opted-in member's portfolio shows current roles first, then past ones", async () => {
  const { controller } = controllerWith({ users: { ada: makeUser({ portfolio: PUBLIC() }) } });

  const portfolio = await controller.getPublicPortfolio("ada");

  assert.equal(portfolio.username, "ada");
  assert.equal(portfolio.name, "Ada Lovelace");
  assert.deepEqual(
    portfolio.roles.map((r) => [r.teamName, r.subteamName, r.roleTitle, r.seasonType, r.current]),
    [
      ["Tech Ops", undefined, "Engineer", "ROLLING", true],
      ["People Portal", "Engineering", "Tech Lead", "SPRING", false],
      ["People Portal", undefined, "Developer", "FALL", false],
    ],
    "the orphaned role is dropped",
  );
  assert.equal(portfolio.isAlumni, false);
  assert.ok(!Number.isNaN(Date.parse(portfolio.syncedAt)));
});

test("the public response carries only whitelisted fields", async () => {
  const { controller } = controllerWith({
    users: {
      ada: makeUser({
        portfolio: PUBLIC({ headline: "Builds tools", githubUrl: "https://github.com/ada" }),
        roleHistory: HISTORY,
        awards: AWARDS,
      }),
    },
  });

  const portfolio = await controller.getPublicPortfolio("ada");
  const serialized = JSON.stringify(portfolio);

  assert.deepEqual(Object.keys(portfolio).sort(), [
    "about",
    "avatar",
    "awards",
    "isAlumni",
    "name",
    "projects",
    "roles",
    "syncedAt",
    "username",
  ]);
  for (const role of portfolio.roles)
    for (const key of Object.keys(role))
      assert.ok(
        ["teamName", "subteamName", "roleTitle", "teamType", "seasonType", "seasonYear", "current"].includes(key),
        `unexpected role field ${key}`,
      );
  for (const award of portfolio.awards)
    for (const key of Object.keys(award))
      assert.ok(["title", "reason", "awardedOn"].includes(key), `unexpected award field ${key}`);
  assert.deepEqual(Object.keys(portfolio.about).sort(), ["githubUrl", "headline"]);

  for (const value of PRIVATE_VALUES) assert.ok(!serialized.includes(value), `private value leaked: ${value}`);
  for (const id of ["pp-fa25", "techops", "hist-1", "award-1", "tp-fa24", "grantedBy", "endedAt"])
    assert.ok(!serialized.includes(id), `internal id leaked: ${id}`);
  assert.ok(!serialized.includes('"pk"'), "user pk must not be exposed");
  /* The Authentik gravatar fallback is not the member's uploaded avatar */
  assert.ok(!serialized.includes("authentik.invalid"));
});

test("the LinkedIn on file is never used for the member-written section", async () => {
  const { controller } = controllerWith({ users: { ada: makeUser({ portfolio: PUBLIC() }) } });
  const portfolio = await controller.getPublicPortfolio("ada");
  assert.equal(portfolio.about, undefined, "nothing written means no section");
});

test("a member who never opted in is not found, without fetching their teams", async () => {
  const { controller, calls } = controllerWith({ users: { ada: makeUser() } });

  const rejection = await rejectionOf(controller.getPublicPortfolio("ada"));

  assert.equal(rejection.status, 404);
  assert.equal(calls.membershipLookups, 0);
});

test("a member who turned the page off is not found", async () => {
  const { controller } = controllerWith({ users: { ada: makeUser({ portfolio: PUBLIC({ isPublic: false }) }) } });
  assert.equal((await rejectionOf(controller.getPublicPortfolio("ada"))).status, 404);
});

test("private, missing, ambiguous and oversized usernames all get the identical 404", async () => {
  const { controller } = controllerWith({ users: { ada: makeUser() } });
  const privateMember = await rejectionOf(controller.getPublicPortfolio("ada"));
  const nobody = await rejectionOf(controller.getPublicPortfolio("no-such-user"));
  const ambiguous = await rejectionOf(
    controllerWith({
      lookupError: new AuthentikClientError(AuthentikClientErrorType.MULTIPLE_RESULTS_RETURNED),
    }).controller.getPublicPortfolio("ada"),
  );
  const oversized = await rejectionOf(controller.getPublicPortfolio("x".repeat(151)));
  const empty = await rejectionOf(controller.getPublicPortfolio(""));

  const expected = { status: 404, message: "Portfolio not found", name: "CustomValidationError" };
  for (const r of [privateMember, nobody, ambiguous, oversized, empty]) assert.deepEqual(r, expected);
});

test("an Authentik outage is reported as an error, not as not-found", async () => {
  const { controller } = controllerWith({
    lookupError: new AuthentikClientError(AuthentikClientErrorType.USERINFO_REQUEST_FAILED),
  });
  await assert.rejects(
    () => controller.getPublicPortfolio("ada"),
    (e) => e instanceof AuthentikClientError && e.code === AuthentikClientErrorType.USERINFO_REQUEST_FAILED,
  );
});

/* ── Role history ────────────────────────────────────────────────────── */

test("role history merges with current roles, de-duplicated", () => {
  const portfolio = buildPublicPortfolio({
    username: "ada",
    name: "Ada",
    avatar: "",
    roles: { "pp-fa25": "Developer" },
    memberships: MEMBERSHIPS,
    roleHistory: HISTORY,
    awards: [],
    settings: PUBLIC(),
    now: NOW,
  });

  assert.deepEqual(
    portfolio.roles.map((r) => [r.teamName, r.roleTitle, r.seasonYear]),
    [
      ["People Portal", "Developer", 2025],
      ["Terp Planner", "Designer", 2024],
    ],
    "the history copy of the current Developer role is dropped",
  );
  assert.deepEqual(
    portfolio.projects.map((p) => [p.name, p.roles, p.firstSeasonYear, p.lastSeasonYear]),
    [
      ["People Portal", ["Developer"], 2025, 2025],
      ["Terp Planner", ["Designer"], 2024, 2024],
    ],
  );
  assert.equal(portfolio.isAlumni, true, "no role is in the current season");
});

test("a project card spans its seasons and lists each role once", () => {
  const portfolio = buildPublicPortfolio({
    username: "ada",
    name: "Ada",
    avatar: "",
    roles: { "pp-fa25": "Developer", "pp-sp26-eng": "Tech Lead" },
    memberships: MEMBERSHIPS,
    roleHistory: [],
    awards: [],
    settings: PUBLIC(),
    now: NOW,
  });
  assert.deepEqual(portfolio.projects, [
    {
      name: "People Portal",
      firstSeasonType: "FALL",
      firstSeasonYear: 2025,
      lastSeasonType: "SPRING",
      lastSeasonYear: 2026,
      roles: ["Developer", "Tech Lead"],
    },
  ]);
});

test("hide switches work on current roles and history entries alike", () => {
  const portfolio = buildPublicPortfolio({
    username: "ada",
    name: "Ada",
    avatar: "",
    roles: { "pp-fa25": "Developer", techops: "Engineer" },
    memberships: MEMBERSHIPS,
    roleHistory: HISTORY,
    awards: [],
    settings: PUBLIC({ hiddenRoleIds: ["pp-fa25", "hist-1"] }),
    now: NOW,
  });
  assert.deepEqual(portfolio.roles.map((r) => r.roleTitle), ["Engineer"]);
  assert.deepEqual(portfolio.projects, [], "hidden roles take their projects with them");
  assert.equal(portfolio.isAlumni, false);
});

test("malformed history entries are dropped, never shown", () => {
  const portfolio = buildPublicPortfolio({
    username: "ada",
    name: "Ada",
    avatar: "",
    roles: {},
    memberships: [],
    roleHistory: [
      { id: "bad id!", teamName: "X", roleTitle: "Y", teamType: "PROJECT", seasonType: "FALL", seasonYear: 2024 },
      { id: "ok", teamName: "<script>", roleTitle: "Y", teamType: "PROJECT", seasonType: "FALL", seasonYear: 2024 },
      "nonsense",
    ],
    awards: [],
    settings: PUBLIC(),
    now: NOW,
  });
  assert.deepEqual(portfolio.roles, []);
});

test("removing a member stores their role in history in the same update", async () => {
  const ada = makeUser();
  const groups = {
    "pp-sp26-eng": {
      pk: "pp-sp26-eng",
      name: "peopleportal-sp26-eng",
      parentPk: "pp-sp26",
      users: [],
      subteamPkList: [],
      subteams: [],
      attributes: { friendlyName: "Engineering", teamType: "PROJECT", seasonType: "SPRING", seasonYear: 2026 },
    },
    "pp-sp26": {
      pk: "pp-sp26",
      name: "peopleportal-sp26",
      parentPk: null,
      users: [{}, {}],
      subteamPkList: ["pp-sp26-eng"],
      subteams: [],
      attributes: { friendlyName: "People Portal", teamType: "PROJECT", seasonType: "SPRING", seasonYear: 2026 },
    },
  };
  const { directory, calls } = fakeDirectory({ users: { ada }, groups });
  const org = new OrgController();
  org.authentikClient = directory;

  await org.removeTeamMemberWrapper({ groupId: "pp-sp26-eng", userPk: 42 });

  assert.equal(calls.updates.length, 1);
  const { roles, roleHistory } = calls.updates[0].payload;
  assert.equal(roles["pp-sp26-eng"], undefined, "the current role is removed");
  assert.equal(roleHistory.length, 1);
  const [entry] = roleHistory;
  assert.deepEqual(
    { ...entry, id: undefined, endedAt: undefined },
    {
      id: undefined,
      teamPk: "pp-sp26-eng",
      teamName: "People Portal",
      subteamName: "Engineering",
      roleTitle: "Tech Lead",
      teamType: "PROJECT",
      seasonType: "SPRING",
      seasonYear: 2026,
      endedAt: undefined,
    },
  );
  assert.match(entry.id, /^[0-9a-f-]{36}$/);
  assert.match(entry.endedAt, /^\d{4}-\d{2}-\d{2}$/);

  /* And the role stays on the portfolio afterwards */
  const portfolio = buildPublicPortfolio({
    username: "ada",
    name: "Ada",
    avatar: "",
    roles: roles,
    memberships: MEMBERSHIPS.filter((m) => m.pk !== "pp-sp26-eng"),
    roleHistory,
    awards: [],
    settings: PUBLIC(),
    now: NOW,
  });
  assert.ok(portfolio.roles.some((r) => r.roleTitle === "Tech Lead" && r.subteamName === "Engineering"));
});

/* ── Awards ──────────────────────────────────────────────────────────── */

test("award endpoints require the corp:membermgmt bindle; the public page needs none", () => {
  const spec = require("../../dist/swagger.json");
  const security = (p, m) => spec.paths[p][m].security;
  const base = "/api/portfolio/teams/{teamId}/members/{userPk}/awards";
  for (const [p, m] of [
    [base, "get"],
    [base, "post"],
    [`${base}/{awardId}`, "delete"],
  ])
    assert.deepEqual(security(p, m), [{ bindles: ["corp:membermgmt"] }], `${m} ${p}`);
  assert.deepEqual(security("/api/portfolio/{username}", "get"), []);
  assert.deepEqual(security("/api/portfolio/me/settings", "patch"), [{ oidc: [] }]);
});

function awardsSetup({ teamId = "pp-sp26", targetGroups = ["pp-sp26-eng"], awards } = {}) {
  const ada = makeUser({ awards });
  ada.groups = targetGroups;
  const groups = {
    "pp-sp26": { pk: "pp-sp26", parentPk: null, subteamPkList: ["pp-sp26-eng"] },
    "pp-sp26-eng": { pk: "pp-sp26-eng", parentPk: "pp-sp26", subteamPkList: [] },
    other: { pk: "other", parentPk: null, subteamPkList: [] },
  };
  const { controller, calls } = controllerWith({ users: { ada }, groups });
  const req = {
    session: { authorizedUser: { pk: 7, email: "lead@terpmail.umd.edu" } },
    bindle: { teamInfo: groups[teamId] },
  };
  return { controller, calls, req, ada };
}

test("a lead grants an award to a member of their team, through a subteam too", async () => {
  const { controller, calls, req } = awardsSetup({ teamId: "pp-sp26-eng" });
  const awards = await controller.grantMemberAward(req, "pp-sp26-eng", 42, {
    title: "Best Demo",
    reason: "Great work",
    awardedOn: "2026-11-30",
  });
  assert.equal(awards.length, 1);
  assert.equal(awards[0].revocable, true);
  const stored = calls.updates[0].payload.awards[0];
  assert.equal(stored.teamPk, "pp-sp26", "recorded against the root team");
  assert.equal(stored.grantedByPk, 7);
});

test("a lead can't grant an award to someone outside their team", async () => {
  const { controller, calls, req } = awardsSetup({ teamId: "other" });
  const rejection = await rejectionOf(
    controller.grantMemberAward(req, "other", 42, { title: "X", awardedOn: "2026-11-30" }),
  );
  assert.equal(rejection.status, 404);
  assert.equal(calls.updates.length, 0);
});

test("a team owner can't grant or revoke their own awards", async () => {
  const { controller, calls, req } = awardsSetup({ awards: AWARDS });
  req.session.authorizedUser.pk = 42;
  for (const attempt of [
    controller.grantMemberAward(req, "pp-sp26", 42, { title: "Me", awardedOn: "2026-11-30" }),
    controller.revokeMemberAward(req, "pp-sp26", 42, "award-1"),
  ])
    assert.deepEqual(await rejectionOf(attempt), {
      status: 403,
      message: "You can't grant or revoke your own awards.",
      name: "CustomValidationError",
    });
  assert.equal(calls.updates.length, 0);
});

test("only the granting team can revoke an award", async () => {
  const { controller, calls, req } = awardsSetup({ awards: AWARDS });
  /* award-2 was granted through pp-fa25, not this team */
  assert.equal((await rejectionOf(controller.revokeMemberAward(req, "pp-sp26", 42, "award-2"))).status, 403);
  assert.equal(calls.updates.length, 0);

  const remaining = await controller.revokeMemberAward(req, "pp-sp26", 42, "award-1");
  assert.deepEqual(remaining.map((a) => a.id), ["award-2"]);
  assert.equal(remaining[0].revocable, false);
});

test("award input is validated: plain text, length caps, a real past date", () => {
  const grant = { teamPk: "t", grantedByPk: 1, now: NOW };
  assert.throws(() => makeAward({ title: "", awardedOn: "2026-01-01" }, grant), (e) => e.status === 400);
  assert.throws(() => makeAward({ title: "x".repeat(81), awardedOn: "2026-01-01" }, grant), (e) => e.status === 400);
  assert.throws(() => makeAward({ title: "<b>Hi</b>", awardedOn: "2026-01-01" }, grant), (e) => e.status === 400);
  assert.throws(() => makeAward({ title: "Hi", reason: "y".repeat(201), awardedOn: "2026-01-01" }, grant), (e) => e.status === 400);
  assert.throws(() => makeAward({ title: "Hi", awardedOn: "2026-02-30" }, grant), (e) => e.status === 400);
  assert.throws(() => makeAward({ title: "Hi", awardedOn: "2027-06-01" }, grant), (e) => e.status === 400);
  const award = makeAward({ title: "  Hi  ", awardedOn: "2026-01-01" }, grant);
  assert.equal(award.title, "Hi");
  assert.equal(award.reason, undefined);
});

test("awards show only while the member leaves them visible, newest first", () => {
  const build = (hiddenAwardIds) =>
    buildPublicPortfolio({
      username: "ada",
      name: "Ada",
      avatar: "",
      roles: {},
      memberships: [],
      roleHistory: [],
      awards: AWARDS,
      settings: PUBLIC({ hiddenAwardIds }),
      now: NOW,
    }).awards;

  assert.deepEqual(build([]).map((a) => a.title), ["Best Demo", "Mentor of the Season"]);
  assert.deepEqual(build(["award-1"]), [{ title: "Mentor of the Season", awardedOn: "2025-12-10" }]);
});

test("a member can hide an award but has no way to add or edit one", async () => {
  const { controller, calls, ada } = awardsSetup({ awards: AWARDS });
  const req = { session: { authorizedUser: { email: ada.email } } };

  await controller.updatePortfolioSettings(req, { hiddenAwardIds: ["award-1"] });
  const payload = calls.updates[0].payload;
  assert.deepEqual(Object.keys(payload), ["portfolio"], "only the portfolio attribute is written");
  assert.deepEqual(payload.portfolio.hiddenAwardIds, ["award-1"]);

  /* Award fields in a settings update are not part of the settings model */
  const next = applyPortfolioSettingsUpdate(normalizePortfolioSettings(undefined), { awards: [{ title: "Fake" }] });
  assert.equal(next.awards, undefined);
});

/* ── Settings and member-written fields ──────────────────────────────── */

test("settings are private by default and malformed values fail closed", () => {
  assert.deepEqual(normalizePortfolioSettings(undefined), { isPublic: false, hiddenRoleIds: [], hiddenAwardIds: [] });
  assert.deepEqual(normalizePortfolioSettings({ isPublic: "true" }), {
    isPublic: false,
    hiddenRoleIds: [],
    hiddenAwardIds: [],
  });
  assert.deepEqual(
    normalizePortfolioSettings({
      isPublic: true,
      hiddenRoleIds: ["a", "a", 7, "bad pk!"],
      headline: "<img onerror=x>",
      githubUrl: "javascript:alert(1)",
    }),
    { isPublic: true, hiddenRoleIds: ["a"], hiddenAwardIds: [] },
  );
});

test("a settings update validates its input and keeps omitted fields", () => {
  const current = { isPublic: true, hiddenRoleIds: ["a"], hiddenAwardIds: [], headline: "Old" };

  assert.deepEqual(applyPortfolioSettingsUpdate(current, { isPublic: false }), { ...current, isPublic: false });
  assert.deepEqual(applyPortfolioSettingsUpdate(current, { hiddenRoleIds: ["b", "b"] }).hiddenRoleIds, ["b"]);
  assert.equal(applyPortfolioSettingsUpdate(current, { headline: "" }).headline, undefined, "empty clears");
  assert.throws(() => applyPortfolioSettingsUpdate(current, { hiddenRoleIds: ["../etc"] }), (e) => e.status === 400);
  assert.throws(
    () => applyPortfolioSettingsUpdate(current, { hiddenAwardIds: Array.from({ length: 201 }, (_, i) => `t${i}`) }),
    (e) => e.status === 400,
  );
});

test("headline is plain text on one line, at most 160 characters", () => {
  const base = normalizePortfolioSettings(undefined);
  assert.equal(applyPortfolioSettingsUpdate(base, { headline: "  Full-stack & design  " }).headline, "Full-stack & design");
  assert.equal(applyPortfolioSettingsUpdate(base, { headline: "x".repeat(160) }).headline.length, 160);
  for (const headline of ["x".repeat(161), "<b>bold</b>", "two\nlines", 42])
    assert.throws(() => applyPortfolioSettingsUpdate(base, { headline }), (e) => e.status === 400, String(headline));
});

test("profile links must be https on the right site, and are normalized", () => {
  assert.equal(normalizeProfileUrl("https://github.com/ada-l/", "github"), "https://github.com/ada-l");
  assert.equal(normalizeProfileUrl("https://www.github.com/ada", "github"), "https://github.com/ada");
  assert.equal(normalizeProfileUrl("https://linkedin.com/in/ada-l", "linkedin"), "https://www.linkedin.com/in/ada-l");
  assert.equal(normalizeProfileUrl("", "github"), "");
  for (const [url, kind] of [
    ["http://github.com/ada", "github"],
    ["github.com/ada", "github"],
    ["javascript:alert(1)", "github"],
    ["https://github.com.evil.example/ada", "github"],
    ["https://user:pw@github.com/ada", "github"],
    ["https://github.com/ada/repo", "github"],
    ["https://github.com/ada?x=1", "github"],
    [`https://github.com/${"a".repeat(200)}`, "github"],
    ["http://www.linkedin.com/in/ada", "linkedin"],
    ["https://www.linkedin.com/company/x", "linkedin"],
  ])
    assert.throws(() => normalizeProfileUrl(url, kind), (e) => e.status === 400, url);
});

test("a member can only change their own settings, taken from the session", async () => {
  const ada = makeUser({ portfolio: PUBLIC({ isPublic: false, hiddenRoleIds: ["techops"] }) });
  const { controller, calls } = controllerWith({ users: { ada } });
  const request = { session: { authorizedUser: { email: ada.email, pk: 42 } } };

  const result = await controller.updatePortfolioSettings(request, {
    isPublic: true,
    headline: "Builds tools",
    githubUrl: "https://github.com/ada",
  });

  assert.deepEqual(result, {
    isPublic: true,
    hiddenRoleIds: ["techops"],
    hiddenAwardIds: [],
    headline: "Builds tools",
    githubUrl: "https://github.com/ada",
  });
  assert.deepEqual(calls.updates, [{ pk: 42, payload: { portfolio: result } }]);
});

test("the settings view lists every role with the id its switch uses", async () => {
  const ada = makeUser({ roleHistory: HISTORY, awards: AWARDS });
  const { controller } = controllerWith({ users: { ada } });

  const view = await controller.getPortfolioSettings({ session: { authorizedUser: { email: ada.email } } });

  assert.deepEqual(view.settings, { isPublic: false, hiddenRoleIds: [], hiddenAwardIds: [] });
  assert.deepEqual(
    view.roles.map((r) => r.id),
    ["techops", "pp-sp26-eng", "pp-fa25", "hist-1"],
  );
  assert.deepEqual(view.awards.map((a) => a.id), ["award-1", "award-2"]);
  assert.ok(!JSON.stringify(view.awards).includes("grantedByPk"));
});

/* ── Share previews ──────────────────────────────────────────────────── */

const SHELL = `<!doctype html>
<html lang="en">
  <head>
    <title>App Dev Club People Portal</title>
  </head>
  <body><div id="root"></div></body>
</html>`;

test("share tags HTML-escape every member value", () => {
  const share = buildShareMeta(
    {
      username: "ada",
      name: `Ada "<script>alert(1)</script>" & Co`,
      avatar: "",
      isAlumni: false,
      syncedAt: NOW.toISOString(),
      roles: [
        { teamName: "T&<b>", roleTitle: `Lead"><x`, teamType: "PROJECT", seasonType: "FALL", seasonYear: 2026, current: true },
      ],
      awards: [],
      projects: [],
    },
    "https://pp.example/u/ada",
  );
  const html = injectShareMeta(SHELL, share);

  assert.ok(!html.includes("<script>"), "no raw script tag");
  assert.ok(!html.includes('"><x'), "no attribute break-out");
  assert.ok(html.includes("Ada &quot;&lt;script&gt;alert(1)&lt;/script&gt;&quot; &amp; Co · Verified by App Dev Club"));
  assert.ok(html.includes('content="Lead&quot;&gt;&lt;x at T&amp;&lt;b&gt;"'));
  assert.equal((html.match(/<title>/g) || []).length, 1, "the title is replaced, not duplicated");
  assert.equal(escapeHtml(`'`), "&#39;");
});

function servePage(load) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pp-share-"));
  const indexHtmlPath = path.join(dir, "index.html");
  fs.writeFileSync(indexHtmlPath, SHELL);
  const handler = portfolioPageHandler({ indexHtmlPath, baseUrl: "https://pp.example", load });
  return async (username) => {
    const res = {
      statusCode: 200,
      headers: {},
      body: "",
      status(code) {
        this.statusCode = code;
        return this;
      },
      set(k, v) {
        this.headers[k] = v;
        return this;
      },
      type() {
        return this;
      },
      send(body) {
        this.body = body;
        return this;
      },
    };
    await handler({ params: { username } }, res);
    return res;
  };
}

test("a public page gets the member's share tags", async () => {
  const ada = makeUser({ portfolio: PUBLIC() });
  const { directory } = fakeDirectory({ users: { ada } });
  const get = servePage((u) => loadPublicPortfolio(directory, u, NOW));

  const res = await get("ada");
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.includes('<meta property="og:title" content="Ada Lovelace · Verified by App Dev Club"'));
  assert.ok(res.body.includes('content="Engineer at Tech Ops"'), "description from current roles");
  assert.ok(res.body.includes('<meta property="og:url" content="https://pp.example/u/ada"'));
  assert.ok(res.body.includes('<meta name="twitter:card" content="summary"'));
});

test("private and missing pages get identical generic tags with no member data", async () => {
  const ada = makeUser({ portfolio: PUBLIC({ isPublic: false }) });
  const { directory } = fakeDirectory({ users: { ada } });
  const get = servePage((u) => loadPublicPortfolio(directory, u, NOW));

  const privatePage = await get("ada");
  const missingPage = await get("nobody");
  const outage = await servePage(async () => {
    throw new Error("down");
  })("ada");

  assert.equal(privatePage.statusCode, missingPage.statusCode);
  assert.equal(privatePage.body, missingPage.body);
  assert.equal(outage.body, missingPage.body);
  for (const leaked of ["Ada", "Lovelace", "Tech Ops", "og:url", "/u/ada"])
    assert.ok(!privatePage.body.includes(leaked), `leaked ${leaked}`);
  assert.ok(privatePage.body.includes('content="App Dev Club People Portal"'));
});
