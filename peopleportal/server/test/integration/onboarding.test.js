const assert = require("node:assert/strict");
const test = require("node:test");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");
const {
    OnboardingService,
    validateGuide,
} = require("../../dist/services/OnboardingService.js");
const {
    OnboardingAssignment,
    OnboardingTemplate,
    OnboardingEnrollment,
} = require("../../dist/models/Onboarding.js");
const {
    OnboardingController,
} = require("../../dist/controllers/OnboardingController.js");

let mongo, service, groups, users;
const guide = (title = "Team guide", id = "first") => ({
    title,
    steps: [
        {
            id,
            title: "Meet your lead",
            body: "Introduce yourself and ask for a first task.",
            url: "/org/teams",
        },
    ],
});
const group = (pk, parentPk = null) => ({
    pk,
    name: pk,
    parentPk,
    users: [],
    subteamPkList: [],
    subteams: [],
    attributes: { friendlyName: pk, peoplePortalCreation: true },
});

test.before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri("onboarding-test"));
    await Promise.all([
        OnboardingAssignment.init(),
        OnboardingTemplate.init(),
        OnboardingEnrollment.init(),
    ]);
});
test.after(async () => {
    await mongoose.disconnect();
    await mongo.stop();
});
test.beforeEach(async () => {
    await Promise.all([
        OnboardingAssignment.deleteMany({}),
        OnboardingTemplate.deleteMany({}),
        OnboardingEnrollment.deleteMany({}),
    ]);
    groups = {
        "root-a": group("root-a"),
        "dev-a": group("dev-a", "root-a"),
        "root-b": group("root-b"),
    };
    groups["root-a"].subteams = [groups["dev-a"]];
    groups["root-a"].subteamPkList = ["dev-a"];
    users = {
        1: {
            pk: 1,
            active: true,
            email: "member@terpmail.umd.edu",
            groups: ["dev-a"],
            groupsInfo: [{ name: "dev-a" }],
        },
        2: {
            pk: 2,
            active: true,
            email: "lead@terpmail.umd.edu",
            groups: ["root-a"],
            groupsInfo: [{ name: "root-a" }],
        },
        3: {
            pk: 3,
            active: true,
            email: "other@terpmail.umd.edu",
            groups: ["root-b"],
            groupsInfo: [{ name: "root-b" }],
        },
    };
    service = new OnboardingService({
        getUserInfo: async (pk) => users[pk],
        getGroupInfo: async (pk) => {
            if (!groups[pk]) throw new Error("Directory unavailable");
            return groups[pk];
        },
    });
});
async function publish(pk = "root-a", title = "Team guide") {
    const draft = await service.getTemplate(2, pk);
    const saved = await service.saveDraft(2, pk, draft.version, guide(title));
    return service.publish(2, pk, saved.version);
}

test("status and GET do not enroll preexisting members", async () => {
    await publish();
    assert.deepEqual((await service.getMine(1, false)).guides, []);
    assert.equal(await OnboardingAssignment.countDocuments(), 0);
});
test("explicit start composes club, root and subteam guides", async () => {
    await publish();
    await publish("dev-a", "Developer setup");
    const state = await service.getMine(1, true);
    assert.deepEqual(
        state.guides.map((g) => g.scope),
        ["club", "root-a", "dev-a"],
    );
    assert.equal(state.pending, true);
});
test("invite intent enrolls only after current membership is confirmed and binds PK", async () => {
    await OnboardingService.planInvite("invite-1", users[1].email, "dev-a");
    users[1].groups = [];
    assert.equal((await service.getMine(1, false)).pending, false);
    users[1].groups = ["dev-a"];
    assert.equal((await service.getMine(1, false)).guides[0].scope, "club");
    const enrollment = await OnboardingEnrollment.findOne({
        key: "invite:invite-1",
    }).lean();
    assert.equal(enrollment.userPk, 1);
    assert.equal(enrollment.email, undefined);
});
test("existing-member enrollment assigns only the new team's guides without repeating club", async () => {
    await publish();
    await publish("dev-a", "Developer setup");
    const otherDraft = await service.saveDraft(3, "root-b", 0, guide());
    await service.publish(3, "root-b", otherDraft.version);
    users[1].groups.push("root-b");
    await OnboardingService.planMembership(1, "dev-a");
    const state = await service.getMine(1, false);
    assert.deepEqual(
        new Set(state.guides.map((g) => g.scope)),
        new Set(["root-a", "dev-a"]),
    );
});
test("repeated membership plans and concurrent reads preserve one assignment", async () => {
    await publish();
    await OnboardingService.planMembership(1, "dev-a");
    await OnboardingService.planMembership(1, "dev-a");
    await Promise.all([
        service.getMine(1),
        service.getMine(1),
        service.getMine(1),
    ]);
    assert.equal(await OnboardingEnrollment.countDocuments(), 1);
    assert.equal(
        await OnboardingAssignment.countDocuments({
            userPk: 1,
            scope: "root-a",
        }),
        1,
    );
});
test("drafts remain private until publication", async () => {
    await service.saveDraft(2, "root-a", 0, guide("Private draft"));
    const state = await service.getMine(1);
    assert.equal(
        state.guides.some((g) => g.title === "Private draft"),
        false,
    );
});
test("publication snapshots do not reset completed members", async () => {
    await publish();
    await service.getMine(1);
    await service.completeStep(1, "root-a", "first");
    await publish("root-a", "Changed guide");
    const assigned = (await service.getMine(1)).guides.find(
        (g) => g.scope === "root-a",
    );
    assert.equal(assigned.title, "Team guide");
    assert.equal(assigned.revision, 1);
    assert.deepEqual(assigned.completedStepIds, ["first"]);
    const newcomer = (await service.getMine(2)).guides.find(
        (g) => g.scope === "root-a",
    );
    assert.equal(newcomer.title, "Changed guide");
    assert.equal(newcomer.revision, 2);
});
test("concurrent completion records both steps and repeat completion is idempotent", async () => {
    await service.getMine(1);
    await Promise.all([
        service.completeStep(1, "club", "welcome"),
        service.completeStep(1, "club", "people"),
        service.completeStep(1, "club", "welcome"),
    ]);
    const record = await OnboardingAssignment.findOne({
        userPk: 1,
        scope: "club",
    }).lean();
    assert.deepEqual([...record.completedStepIds].sort(), [
        "people",
        "welcome",
    ]);
});
test("step completion is limited to an assigned step and session user", async () => {
    await service.getMine(1);
    await assert.rejects(
        service.completeStep(1, "club", "made-up"),
        (e) => e.status === 404,
    );
    await assert.rejects(
        service.completeStep(3, "club", "welcome"),
        (e) => e.status === 404,
    );
});
test("removed membership immediately hides guide and forbids completion", async () => {
    await publish();
    await service.getMine(1);
    users[1].groups = [];
    assert.equal(
        (await service.getMine(1)).guides.some((g) => g.scope === "root-a"),
        false,
    );
    await assert.rejects(
        service.completeStep(1, "root-a", "first"),
        (e) => e.status === 403,
    );
});
test("archived root hides both root and child content", async () => {
    await publish();
    await publish("dev-a");
    await service.getMine(1);
    groups["root-a"].attributes.flaggedForDeletion = true;
    assert.deepEqual(
        (await service.getMine(1)).guides.map((g) => g.scope),
        ["club"],
    );
    await assert.rejects(
        service.getTemplate(2, "dev-a"),
        (e) => e.status === 403,
    );
});
test("inactive users cannot read even club content", async () => {
    users[1].active = false;
    await assert.rejects(service.getMine(1), (e) => e.status === 403);
});
test("a directory failure fails closed rather than using old membership", async () => {
    users[1].groups = ["missing"];
    await assert.rejects(service.getMine(1), /Directory unavailable/);
});
test("cross-team editors and ordinary hiring reviewers cannot edit", async () => {
    await assert.rejects(
        service.getTemplate(3, "root-a"),
        (e) => e.status === 403,
    );
    groups["dev-a"].attributes.bindlePermissions = {
        PeoplePortalClient: { "corp:membermgmt": true },
    };
    await assert.rejects(
        service.saveDraft(1, "root-a", 0, guide()),
        (e) => e.status === 403,
    );
});
test("dedicated onboarding delegation permits that hierarchy only", async () => {
    groups["dev-a"].attributes.bindlePermissions = {
        PeoplePortalClient: { "corp:onboardingmgmt": true },
    };
    await service.saveDraft(1, "root-a", 0, guide());
    await service.saveDraft(1, "dev-a", 0, guide());
    await assert.rejects(
        service.getTemplate(1, "root-b"),
        (e) => e.status === 403,
    );
});
test("stale draft writes and publications return conflicts", async () => {
    await service.saveDraft(2, "root-a", 0, guide());
    await assert.rejects(
        service.saveDraft(2, "root-a", 0, guide()),
        (e) => e.status === 409,
    );
    await assert.rejects(
        service.publish(2, "root-a", 0),
        (e) => e.status === 409,
    );
    await service.publish(2, "root-a", 1);
    await assert.rejects(
        service.saveDraft(2, "root-a", 1, guide()),
        (e) => e.status === 409,
    );
});
test("content validation rejects script links, duplicate IDs and oversized content", () => {
    for (const url of [
        "javascript:alert(1)",
        "data:text/html,x",
        "//evil.invalid",
        "/\\evil.invalid",
        "https://user:pass@host.invalid",
    ]) {
        const value = guide();
        value.steps[0].url = url;
        assert.throws(() => validateGuide(value));
    }
    assert.throws(() =>
        validateGuide({
            title: "X",
            steps: [...guide().steps, ...guide().steps],
        }),
    );
    assert.throws(() =>
        validateGuide({
            title: "X",
            steps: [{ id: "one", title: "X", body: "x".repeat(10001) }],
        }),
    );
    assert.equal(validateGuide(guide()).steps[0].url, "/org/teams");
});
test("controller derives identity from session and rejects cross-site writes", async () => {
    const controller = new OnboardingController();
    controller.service = service;
    const req = {
        session: { authorizedUser: { pk: 1 } },
        get: () => undefined,
    };
    await controller.start(req);
    await controller.complete(req, { scope: "club", stepId: "welcome" });
    assert.equal(
        (await service.getMine(1)).guides[0].completedStepIds.includes(
            "welcome",
        ),
        true,
    );
    await assert.rejects(
        controller.start({
            ...req,
            get: (key) => (key === "sec-fetch-site" ? "cross-site" : undefined),
        }),
        (e) => e.status === 403,
    );
    await assert.rejects(
        controller.mine({ session: {}, get: () => undefined }),
        (e) => e.status === 401,
    );
});

test("generated HTTP routes authenticate and validate the onboarding contract", async () => {
    const express = require("express");
    const request = require("supertest");
    const auth = require("../../dist/auth.js");
    const originalAuth = auth.expressAuthentication;
    const originalMine = OnboardingController.prototype.mine;
    const originalComplete = OnboardingController.prototype.complete;
    auth.expressAuthentication = async (req) => {
        if (req.headers["x-test-viewer"] !== "1")
            throw Object.assign(new Error("Unauthorized"), { status: 401 });
        req.session = { authorizedUser: { pk: 1 } };
        return true;
    };
    OnboardingController.prototype.mine = function (req) {
        this.service = service;
        return originalMine.call(this, req);
    };
    OnboardingController.prototype.complete = function (req, body) {
        this.service = service;
        return originalComplete.call(this, req, body);
    };
    try {
        const app = express();
        app.use(express.json());
        require("../../dist/routes.js").RegisterRoutes(app);
        app.use((error, _req, res, _next) =>
            res.status(error.status || 500).json({ message: error.message }),
        );
        await request(app).get("/api/onboarding/me").expect(401);
        await service.getMine(1);
        const state = await request(app)
            .get("/api/onboarding/me")
            .set("x-test-viewer", "1")
            .expect(200);
        assert.equal(state.body.guides[0].scope, "club");
        await request(app)
            .post("/api/onboarding/steps/complete")
            .set("x-test-viewer", "1")
            .send({ scope: "club", stepId: "welcome", userPk: 3 })
            .expect(400);
        await request(app)
            .post("/api/onboarding/steps/complete")
            .set("x-test-viewer", "1")
            .send({ scope: "club", stepId: "welcome" })
            .expect(204);
    } finally {
        auth.expressAuthentication = originalAuth;
        OnboardingController.prototype.mine = originalMine;
        OnboardingController.prototype.complete = originalComplete;
    }
});

test("manual membership records recoverable intent before touching Authentik", async () => {
    const {
        OrgController,
    } = require("../../dist/controllers/OrgController.js");
    const controller = new OrgController();
    users[1].groups = [];
    users[1].attributes = { roles: {} };
    let sawIntent = false;
    controller.authentikClient = {
        getUserInfo: async () => users[1],
        getGroupInfo: async () => ({
            ...groups["dev-a"],
            parentInfo: groups["root-a"],
        }),
        addGroupMember: async () => {
            sawIntent = !!(await OnboardingEnrollment.exists({
                userPk: 1,
                groupPk: "dev-a",
            }));
            throw new Error("Directory write failed");
        },
    };
    // The wrapper fetches the root after seeing parentInfo.
    controller.authentikClient.getGroupInfo = async (pk) =>
        pk === "root-a"
            ? groups[pk]
            : { ...groups[pk], parentInfo: groups["root-a"] };
    await assert.rejects(
        controller.addTeamMemberWrapper({
            groupId: "dev-a",
            userPk: 1,
            roleTitle: "Developer",
        }),
        /Directory write failed/,
    );
    assert.equal(sawIntent, true);
    assert.equal((await service.getMine(1, false)).guides.length, 0);
});

test("new-account acceptance records welcome intent before account creation", async () => {
    const {
        OrgController,
    } = require("../../dist/controllers/OrgController.js");
    const { Invite } = require("../../dist/models/Invites.js");
    const controller = new OrgController();
    const invite = await Invite.create({
        inviteName: "New Member",
        inviteEmail: users[1].email,
        roleTitle: "Developer",
        teamName: "Team A",
        teamPk: "root-a",
        subteamPk: "dev-a",
        inviterPk: 2,
        expiresAt: new Date(Date.now() + 60000),
    });
    let sawIntent = false;
    controller.slackClient = { validateUserPresence: async () => true };
    controller.authentikClient = {
        getGroupInfo: async (pk) => groups[pk],
        createNewUser: async () => {
            sawIntent = !!(await OnboardingEnrollment.exists({
                key: `invite:${invite._id}`,
            }));
            return true;
        },
    };
    await controller.acceptInvite(String(invite._id), {
        password: "wisteria river magnet mountain silver",
        major: "Computer Science",
        expectedGrad: new Date("2029-05-01"),
        phoneNumber: "+13015550100",
    });
    assert.equal(sawIntent, true);
    assert.equal(await Invite.exists({ _id: invite._id }), null);
    assert.equal((await service.getMine(1, false)).guides[0].scope, "club");
});

test("explicit frontend origin supports split-port development without admitting other origins", async () => {
    const controller = new OnboardingController();
    controller.service = service;
    const oldBase = process.env.PEOPLEPORTAL_BASE_URL;
    const oldUi = process.env.PEOPLEPORTAL_WEBUI_ORIGIN;
    process.env.PEOPLEPORTAL_BASE_URL = "http://localhost:3000";
    process.env.PEOPLEPORTAL_WEBUI_ORIGIN = "http://localhost:5173";
    const req = (origin) => ({
        session: { authorizedUser: { pk: 1 } },
        get: (key) =>
            key === "origin"
                ? origin
                : key === "sec-fetch-site"
                  ? "same-site"
                  : undefined,
    });
    try {
        assert.equal(
            (await controller.start(req("http://localhost:5173"))).guides[0]
                .scope,
            "club",
        );
        await assert.rejects(
            controller.start(req("http://localhost:3000")),
            (e) => e.status === 403,
        );
        await assert.rejects(
            controller.start(req("https://other.invalid")),
            (e) => e.status === 403,
        );
    } finally {
        if (oldBase === undefined) delete process.env.PEOPLEPORTAL_BASE_URL;
        else process.env.PEOPLEPORTAL_BASE_URL = oldBase;
        if (oldUi === undefined) delete process.env.PEOPLEPORTAL_WEBUI_ORIGIN;
        else process.env.PEOPLEPORTAL_WEBUI_ORIGIN = oldUi;
    }
});
