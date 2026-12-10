/** Local-only manual-test fixtures. Never sends mail or provisions external tools. */
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import mongoose from "mongoose";
import log from "loglevel";
import { isDevelopment, loadEnvironmentFiles } from "../src/config/environment";

loadEnvironmentFiles();
const marker = "people-portal-onboarding-lab-v1";
const reset = process.argv.includes("--reset");
const restartNew = process.argv.includes("--restart-new-member");
const local = new Set([
    "localhost",
    "127.0.0.1",
    "[::1]",
    "host.docker.internal",
]);
function requireLocal(key: string): string {
    const value = process.env[key];
    if (!value || !local.has(new URL(value).hostname))
        throw new Error(`${key} must point to a local service.`);
    return value.replace(/\/$/, "");
}

async function main() {
    if (!isDevelopment)
        throw new Error("Onboarding fixtures require NODE_ENV=development.");
    const base = requireLocal("PEOPLEPORTAL_AUTHENTIK_ENDPOINT");
    const mongo = requireLocal("PEOPLEPORTAL_MONGO_URL");
    requireLocal("PEOPLEPORTAL_BASE_URL");
    const token = process.env.PEOPLEPORTAL_AUTHENTIK_TOKEN;
    if (!token) throw new Error("The local Authentik API token is missing.");
    // The directory client's Axios errors include request headers. Do not log them.
    log.disableAll();
    async function api(
        route: string,
        method = "GET",
        body?: unknown,
    ): Promise<any> {
        const result = await fetch(`${base}/api/v3/core/${route}`, {
            method,
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            signal: AbortSignal.timeout(10000),
        });
        if (!result.ok)
            throw new Error(
                `Local directory request failed (${result.status}) at ${route.split("?")[0]}.`,
            );
        return result.status === 204 ? undefined : result.json();
    }
    let ready = false;
    for (let attempt = 0; attempt < 60; attempt++) {
        try {
            await api("users/me/");
            ready = true;
            break;
        } catch {
            await new Promise((resolve) => setTimeout(resolve, 2000));
        }
    }
    if (!ready)
        throw new Error(
            "Local Authentik is not ready or its API token was rejected.",
        );
    await mongoose.connect(mongo);
    const { OnboardingService } =
        await import("../src/services/OnboardingService");
    const { OnboardingAssignment, OnboardingEnrollment, OnboardingTemplate } =
        await import("../src/models/Onboarding");
    const credentialsPath =
        process.env.PEOPLEPORTAL_SEED_CREDENTIALS ||
        path.resolve(process.cwd(), "../../..", "onboarding-test-logins.json");
    if (
        fs.existsSync(credentialsPath) &&
        fs.lstatSync(credentialsPath).isSymbolicLink()
    )
        throw new Error("Fixture credentials path must not be a symlink.");
    let credentials: {
        fixture: string;
        password: string;
        users: { username: string; scenario: string }[];
    };
    if (fs.existsSync(credentialsPath)) {
        credentials = JSON.parse(fs.readFileSync(credentialsPath, "utf8"));
        if (credentials.fixture !== marker || !credentials.password)
            throw new Error(
                "The credentials file is not an onboarding fixture file.",
            );
    } else {
        credentials = {
            fixture: marker,
            password: `Local-${randomBytes(24).toString("base64url")}!`,
            users: [],
        };
        fs.writeFileSync(
            credentialsPath,
            JSON.stringify(credentials, null, 2) + "\n",
            { mode: 0o600, flag: "wx" },
        );
    }
    fs.chmodSync(credentialsPath, 0o600);
    async function ensureGroup(
        name: string,
        friendlyName: string,
        parent?: string,
        editor = false,
    ): Promise<string> {
        const found = (
            await api(`groups/?name=${encodeURIComponent(name)}`)
        ).results.find((group: any) => group.name === name);
        if (found && found.attributes?.onboardingLabFixture !== marker)
            throw new Error(`Refusing to change unmarked group ${name}.`);
        const payload = {
            name,
            is_superuser: false,
            parents: parent ? [parent] : [],
            attributes: {
                onboardingLabFixture: marker,
                peoplePortalCreation: true,
                friendlyName,
                description:
                    "Local onboarding test fixture. No external resources.",
                teamType: "PROJECT",
                seasonType: "FALL",
                seasonYear: new Date().getFullYear(),
                teamStartDate: `${new Date().getFullYear()}-08-01`,
                teamEndDate: `${new Date().getFullYear() + 1}-05-31`,
                rootTeamSettings: {},
                bindlePermissions: editor
                    ? { PeoplePortalClient: { "corp:onboardingmgmt": true } }
                    : {},
            },
        };
        if (found) {
            if (reset) await api(`groups/${found.pk}/`, "PATCH", payload);
            return found.pk;
        }
        return (await api("groups/", "POST", payload)).pk;
    }
    const root = await ensureGroup("seed-onboarding-lab", "Onboarding Lab");
    const members = await ensureGroup(
        "seed-onboarding-lab-members",
        "Lab members",
        root,
    );
    const editors = await ensureGroup(
        "seed-onboarding-lab-editors",
        "Lab editors",
        root,
        true,
    );
    const second = await ensureGroup(
        "seed-onboarding-second",
        "Onboarding Second Team",
    );
    const otherMembers = await ensureGroup(
        "seed-onboarding-second-members",
        "Second team members",
        second,
    );
    const definitions = [
        {
            short: "lead",
            name: "Onboarding Team Lead",
            groups: [root, second],
            scenario:
                "Owns both test teams; edits and publishes guides; adds returning member to second team.",
        },
        {
            short: "new",
            name: "Onboarding New Member",
            groups: [members],
            scenario: "Account setup complete; club and team guides untouched.",
        },
        {
            short: "returning",
            name: "Onboarding Returning Member",
            groups: [members],
            scenario:
                "Club complete, root team partly complete. Test resume and joining a second team.",
        },
        {
            short: "editor",
            name: "Onboarding Delegated Editor",
            groups: [editors],
            scenario:
                "Has corp:onboardingmgmt through Lab editors. No team ownership or recruitment rights.",
        },
        {
            short: "outsider",
            name: "Onboarding Other Member",
            groups: [otherMembers],
            scenario:
                "Member of second team only. Must not read Lab guides or edit Lab templates.",
        },
    ];
    const userPks = new Map<string, number>();
    const fresh = new Set<string>();
    for (const definition of definitions) {
        const username = `seed-onboarding-${definition.short}`;
        const found = (
            await api(`users/?username=${encodeURIComponent(username)}`)
        ).results.find((user: any) => user.username === username);
        if (found && found.attributes?.onboardingLabFixture !== marker)
            throw new Error(`Refusing to change unmarked user ${username}.`);
        const payload = {
            username,
            name: definition.name,
            email: `${username}@terpmail.umd.edu`,
            is_active: true,
            type: "internal",
            groups: definition.groups,
            attributes: {
                onboardingLabFixture: marker,
                peoplePortalCreation: true,
                major: "Computer Science",
                expectedGrad: "2029-05-01",
                phoneNumber: "+13015550100",
                roles: Object.fromEntries(
                    definition.groups.map((pk) => [
                        pk,
                        definition.short === "lead" ? "Team Lead" : "Member",
                    ]),
                ),
            },
        };
        const record = found || (await api("users/", "POST", payload));
        userPks.set(definition.short, record.pk);
        if (!found || reset) {
            if (found) await api(`users/${found.pk}/`, "PATCH", payload);
            await api(`users/${record.pk}/set_password/`, "POST", {
                password: credentials.password,
            });
            fresh.add(definition.short);
        }
    }
    credentials.users = definitions.map((definition) => ({
        username: `seed-onboarding-${definition.short}`,
        scenario: definition.scenario,
    }));
    fs.writeFileSync(
        credentialsPath,
        JSON.stringify(credentials, null, 2) + "\n",
        { mode: 0o600 },
    );
    const fixturePks = [...userPks.values()];
    const fixtureScopes = [
        "club",
        root,
        members,
        editors,
        second,
        otherMembers,
    ];
    if (reset) {
        await OnboardingAssignment.deleteMany({
            userPk: { $in: fixturePks },
            scope: { $in: fixtureScopes },
        });
        await OnboardingEnrollment.deleteMany({
            userPk: { $in: fixturePks },
            groupPk: { $in: fixtureScopes },
        });
        await OnboardingTemplate.deleteMany({
            teamPk: { $in: [root, members, editors, second, otherMembers] },
        });
    }
    const service = new OnboardingService();
    const leadPk = userPks.get("lead")!;
    const guides = [
        {
            pk: root,
            title: "Your first week in Onboarding Lab",
            steps: [
                {
                    id: "hello",
                    title: "Meet the team",
                    body: "Test fixture: introduce yourself to your lead and find out which project you are joining.",
                    url: "/org/teams/" + root,
                },
                {
                    id: "workflow",
                    title: "Learn the development workflow",
                    body: "Test fixture: your lead should explain task assignment, branches, pull requests, reviews, tests and releases. These are sample instructions, not club policy.",
                },
                {
                    id: "first-task",
                    title: "Choose a first task",
                    body: "Test fixture: ask the lead for a small first task and confirm when to meet.",
                },
            ],
        },
        {
            pk: members,
            title: "Lab members: setup",
            steps: [
                {
                    id: "setup",
                    title: "Set up your environment",
                    body: "Test fixture: follow the team's repository README. Ask your lead for help if any account or dependency is missing.",
                    url: "https://git.appdevclub.com",
                },
            ],
        },
        {
            pk: second,
            title: "Welcome to your second team",
            steps: [
                {
                    id: "second-hello",
                    title: "Meet your new lead",
                    body: "This checklist should appear when an existing member is added to the second team. Their completed club introduction should stay completed.",
                },
            ],
        },
    ];
    for (const guide of guides) {
        const current = await service.getTemplate(leadPk, guide.pk);
        if (current.publishedRevision === 0) {
            const saved = await service.saveDraft(
                leadPk,
                guide.pk,
                current.version,
                { title: guide.title, steps: guide.steps },
            );
            await service.publish(leadPk, guide.pk, saved.version);
        }
    }
    if (fresh.has("new")) {
        // This fixture starts AFTER credential setup. It does not fake Slack verification.
        await OnboardingService.planInvite(
            "local-lab-new-member",
            "seed-onboarding-new@terpmail.umd.edu",
            members,
        );
        await service.getMine(userPks.get("new")!, false);
    }
    if (fresh.has("returning")) {
        const pk = userPks.get("returning")!;
        await OnboardingService.planMembership(pk, members);
        const state = await service.getMine(pk, true);
        for (const step of state.guides.find((guide) => guide.scope === "club")!
            .steps)
            await service.completeStep(pk, "club", step.id);
        await service.completeStep(pk, root, "hello");
    }
    if (restartNew) {
        const pk = userPks.get("new")!;
        await OnboardingAssignment.deleteMany({
            userPk: pk,
            scope: { $in: fixtureScopes },
        });
        await service.getMine(pk, true);
    }
    console.log(
        `Onboarding lab ${reset ? "reset" : "ready"}: 5 accounts, 2 teams, 3 published guides.`,
    );
    console.log(
        `Open ${credentialsPath} locally for logins. Passwords were not printed.`,
    );
    console.log(
        `Team editor: http://localhost:5173/org/teams/${root}/onboarding`,
    );
    console.log("Welcome: http://localhost:5173/welcome");
}
main()
    .catch((error: unknown) => {
        console.error(
            error instanceof Error
                ? error.message
                : "Could not prepare onboarding fixtures.",
        );
        process.exitCode = 1;
    })
    .finally(async () => {
        await mongoose.disconnect();
    });
