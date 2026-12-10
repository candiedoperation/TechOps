import { AuthentikClient } from "../clients/AuthentikClient";
import { GetGroupInfoResponse } from "../clients/AuthentikClient/models";
import { BindleController } from "../controllers/BindleController";
import {
    OnboardingAssignment,
    OnboardingEnrollment,
    OnboardingGuide,
    OnboardingStep,
    OnboardingTemplate,
} from "../models/Onboarding";
import { CustomValidationError, ResourceAccessError } from "../utils/errors";

export interface OnboardingTemplateView {
    teamPk: string;
    teamName: string;
    version: number;
    draft: OnboardingGuide;
    publishedRevision: number;
}
export interface OnboardingState {
    guides: (OnboardingGuide & {
        scope: string;
        revision: number;
        completedStepIds: string[];
    })[];
    pending: boolean;
    teams: {
        pk: string;
        name: string;
        parentPk: string | null;
        hasGuide: boolean;
    }[];
}

export const CLUB_GUIDE: OnboardingGuide = {
    title: "Welcome to App Dev Club",
    steps: [
        {
            id: "welcome",
            title: "Start with your team",
            body: "App Dev Club brings members together to work on projects and support the club. Your team is your starting point: find its members and ask your lead what you will be working on.",
            url: "/org/teams",
        },
        {
            id: "people",
            title: "Find people and update your profile",
            body: "People lists club members and their profiles. Teams and the org chart show how the club is organized. Open your profile from the account menu and check that your information is correct.",
            url: "/org/people",
        },
        {
            id: "meetings",
            title: "Find meetings and events",
            body: "Your team's page links to its meetings. Open a meeting to see its details and use check-in when instructed. Community Events lists club events. Confirm meeting and communication expectations with your lead.",
            url: "/org/teams",
        },
        {
            id: "development",
            title: "Understand the development process",
            body: "Before starting a task, confirm the repository, setup instructions and task tracker with your lead. Ask how your team handles branches, pull requests, review, testing and releases. The team guides below are where your leads can explain their specific process.",
            url: "https://git.appdevclub.com",
        },
        {
            id: "first-action",
            title: "Take your first step",
            body: "Introduce yourself in your team's Slack channel and ask your lead for a first task or next meeting. If a link or account does not work, contact your lead. Completing this checklist does not grant access to external tools.",
            url: "https://wiki.appdevclub.com/people-portal-user-guide/intro",
        },
    ],
};

export function validateGuide(guide: OnboardingGuide): OnboardingGuide {
    if (
        !guide ||
        typeof guide.title !== "string" ||
        !guide.title.trim() ||
        guide.title.length > 120 ||
        !Array.isArray(guide.steps) ||
        guide.steps.length < 1 ||
        guide.steps.length > 30
    )
        throw new CustomValidationError(
            400,
            "Provide a title and between 1 and 30 steps.",
        );
    const ids = new Set<string>();
    const steps = guide.steps.map((step): OnboardingStep => {
        if (
            !step ||
            typeof step.id !== "string" ||
            !/^[a-zA-Z0-9_-]{1,80}$/.test(step.id) ||
            ids.has(step.id) ||
            typeof step.title !== "string" ||
            !step.title.trim() ||
            step.title.length > 160 ||
            typeof step.body !== "string" ||
            !step.body.trim() ||
            step.body.length > 10000
        )
            throw new CustomValidationError(
                400,
                "Each step needs a unique ID, title and instructions within the size limits.",
            );
        ids.add(step.id);
        const clean: OnboardingStep = {
            id: step.id,
            title: step.title.trim(),
            body: step.body.trim(),
        };
        if (step.url) {
            if (typeof step.url !== "string" || step.url.length > 2000)
                throw new CustomValidationError(400, "Invalid step link.");
            if (!/^(https?:\/\/|\/(?![\\/]))/.test(step.url))
                throw new CustomValidationError(
                    400,
                    "Links must use http(s) or a local portal path.",
                );
            let url: URL;
            try {
                url = new URL(step.url, "https://portal.invalid");
            } catch {
                throw new CustomValidationError(400, "Invalid step link.");
            }
            if (
                !["https:", "http:"].includes(url.protocol) ||
                url.username ||
                url.password ||
                (step.url.startsWith("/") && !/^\/(?![\\/])/.test(step.url)) ||
                step.url.includes("\\")
            )
                throw new CustomValidationError(
                    400,
                    "Links must use http(s) or a local portal path.",
                );
            clean.url = step.url;
        }
        return clean;
    });
    return { title: guide.title.trim(), steps };
}

export class OnboardingService {
    constructor(private directory = new AuthentikClient()) {}

    private async liveUser(userPk: number) {
        const user = await this.directory.getUserInfo(userPk);
        if (!user.active)
            throw new ResourceAccessError(403, "This account is inactive.");
        return user;
    }

    private async activeGroup(groupPk: string) {
        const group = await this.directory.getGroupInfo(groupPk, {
            includeUsers: false,
            includeChildren: false,
            disableSubteamMemberPopulate: true,
        });
        if (
            !group.attributes.peoplePortalCreation ||
            group.attributes.flaggedForDeletion ||
            group.attributes.archivedAt
        )
            throw new ResourceAccessError(403, "This team is unavailable.");
        return group;
    }

    /** Read membership from Authentik, not potentially stale OIDC group claims. */
    async membershipScopes(
        userPk: number,
    ): Promise<Map<string, GetGroupInfoResponse>> {
        const user = await this.liveUser(userPk);
        const groups = new Map<string, GetGroupInfoResponse>();
        for (const pk of user.groups) {
            const group = await this.directory.getGroupInfo(pk, {
                includeUsers: false,
                includeChildren: false,
                disableSubteamMemberPopulate: true,
            });
            if (
                !group.attributes.peoplePortalCreation ||
                group.attributes.flaggedForDeletion ||
                group.attributes.archivedAt
            )
                continue;
            if (group.parentPk) {
                const root = await this.directory.getGroupInfo(group.parentPk, {
                    includeUsers: false,
                    includeChildren: false,
                    disableSubteamMemberPopulate: true,
                });
                if (
                    !root.attributes.peoplePortalCreation ||
                    root.attributes.flaggedForDeletion ||
                    root.attributes.archivedAt
                )
                    continue;
                groups.set(root.pk, root);
            }
            groups.set(group.pk, group);
        }
        return groups;
    }

    async authorizeEditor(userPk: number, groupPk: string) {
        const user = await this.liveUser(userPk);
        const group = await this.activeGroup(groupPk);
        const root = group.parentPk
            ? await this.activeGroup(group.parentPk)
            : group;
        const rootWithChildren = await this.directory.getGroupInfo(root.pk);
        const names = rootWithChildren.subteams
            .filter(
                (g) =>
                    user.groups.includes(g.pk) &&
                    !g.attributes.flaggedForDeletion &&
                    !g.attributes.archivedAt,
            )
            .map((g) => g.name);
        const permitted =
            user.groups.includes(root.pk) ||
            BindleController.getEffectivePermissionSet(
                rootWithChildren,
                names,
            ).has("corp:onboardingmgmt");
        if (!user.is_superuser && !permitted)
            throw new ResourceAccessError(
                403,
                "Only this team's owners or delegated onboarding editors can edit its guide.",
            );
        return group;
    }

    async getTemplate(
        userPk: number,
        teamPk: string,
    ): Promise<OnboardingTemplateView> {
        const group = await this.authorizeEditor(userPk, teamPk);
        const template = await OnboardingTemplate.findOne({ teamPk })
            .lean()
            .exec();
        return {
            teamPk,
            teamName: group.attributes.friendlyName || group.name,
            version: template?.version ?? 0,
            draft: template?.draft ?? {
                title: `Welcome to ${group.attributes.friendlyName || group.name}`,
                steps: [],
            },
            publishedRevision: template?.published?.revision ?? 0,
        };
    }

    async saveDraft(
        userPk: number,
        teamPk: string,
        version: number,
        guide: OnboardingGuide,
    ) {
        await this.authorizeEditor(userPk, teamPk);
        if (!Number.isSafeInteger(version) || version < 0)
            throw new CustomValidationError(400, "Invalid draft version.");
        await OnboardingTemplate.init();
        const draft = validateGuide(guide);
        if (version === 0) {
            try {
                await OnboardingTemplate.create({
                    teamPk,
                    version: 1,
                    draft,
                    updatedBy: userPk,
                });
            } catch (error) {
                if ((error as { code?: number }).code === 11000)
                    throw new CustomValidationError(
                        409,
                        "The guide changed. Reload before saving.",
                    );
                throw error;
            }
        } else {
            const result = await OnboardingTemplate.updateOne(
                { teamPk, version },
                { $set: { draft, updatedBy: userPk }, $inc: { version: 1 } },
            );
            if (!result.matchedCount)
                throw new CustomValidationError(
                    409,
                    "The guide changed. Reload before saving.",
                );
        }
        return this.getTemplate(userPk, teamPk);
    }

    async publish(userPk: number, teamPk: string, version: number) {
        await this.authorizeEditor(userPk, teamPk);
        const template = await OnboardingTemplate.findOne({ teamPk, version })
            .lean()
            .exec();
        if (!template)
            throw new CustomValidationError(
                409,
                "Save or reload the draft before publishing.",
            );
        const published = {
            ...validateGuide(template.draft),
            revision: (template.published?.revision ?? 0) + 1,
        };
        const result = await OnboardingTemplate.updateOne(
            { teamPk, version },
            { $set: { published, updatedBy: userPk }, $inc: { version: 1 } },
        );
        if (!result.matchedCount)
            throw new CustomValidationError(
                409,
                "The guide changed. Reload before publishing.",
            );
        return this.getTemplate(userPk, teamPk);
    }

    private async assign(
        userPk: number,
        scope: string,
        guide: OnboardingGuide,
        revision: number,
    ) {
        await OnboardingAssignment.init();
        try {
            await OnboardingAssignment.updateOne(
                { userPk, scope },
                {
                    $setOnInsert: {
                        userPk,
                        scope,
                        title: guide.title,
                        steps: guide.steps,
                        revision,
                        completedStepIds: [],
                    },
                },
                { upsert: true },
            );
        } catch (error) {
            if ((error as { code?: number }).code !== 11000) throw error;
        }
    }

    /** Record intent BEFORE the external write; only live memberships unlock it. */
    static async planMembership(userPk: number, groupPk: string) {
        await OnboardingEnrollment.init();
        await OnboardingEnrollment.updateOne(
            { key: `member:${userPk}:${groupPk}` },
            { $setOnInsert: { userPk, groupPk, includeClub: false } },
            { upsert: true },
        );
    }
    static async planInvite(inviteId: string, email: string, groupPk: string) {
        await OnboardingEnrollment.init();
        await OnboardingEnrollment.updateOne(
            { key: `invite:${inviteId}` },
            {
                $setOnInsert: {
                    email: email.toLowerCase(),
                    groupPk,
                    includeClub: true,
                },
            },
            { upsert: true },
        );
    }

    async getMine(userPk: number, optIn = true): Promise<OnboardingState> {
        const user = await this.liveUser(userPk);
        const groups = await this.membershipScopes(userPk);
        const intents = await OnboardingEnrollment.find({
            $or: [
                { userPk },
                { userPk: { $exists: false }, email: user.email.toLowerCase() },
            ],
        })
            .lean()
            .exec();
        const activeIntents = intents.filter((intent) =>
            groups.has(intent.groupPk),
        );
        for (const intent of activeIntents) {
            if (intent.userPk === undefined)
                await OnboardingEnrollment.updateOne(
                    { _id: intent._id, userPk: { $exists: false } },
                    { $set: { userPk }, $unset: { email: 1 } },
                );
        }
        const hasClub = await OnboardingAssignment.exists({
            userPk,
            scope: "club",
        });
        if (
            optIn ||
            hasClub ||
            activeIntents.some((intent) => intent.includeClub)
        )
            await this.assign(userPk, "club", CLUB_GUIDE, 1);
        // Team membership changes alone enroll members in the destination
        // hierarchy. Club orientation also offers guides for their other teams.
        const enrollmentScopes = new Set<string>();
        if (
            optIn ||
            hasClub ||
            activeIntents.some((intent) => intent.includeClub)
        ) {
            for (const pk of groups.keys()) enrollmentScopes.add(pk);
        } else {
            for (const { groupPk } of activeIntents) {
                enrollmentScopes.add(groupPk);
                const parentPk = groups.get(groupPk)?.parentPk;
                if (parentPk) enrollmentScopes.add(parentPk);
            }
        }
        for (const pk of enrollmentScopes) {
            const template = await OnboardingTemplate.findOne({ teamPk: pk })
                .lean()
                .exec();
            if (template?.published)
                await this.assign(
                    userPk,
                    pk,
                    template.published,
                    template.published.revision,
                );
        }
        const assignments = await OnboardingAssignment.find({
            userPk,
            scope: { $in: ["club", ...groups.keys()] },
        })
            .sort({ createdAt: 1 })
            .lean()
            .exec();
        const guides = assignments.map((a) => ({
            scope: a.scope,
            title: a.title,
            revision: a.revision,
            steps: a.steps,
            completedStepIds: a.completedStepIds,
        }));
        guides.sort((a, b) =>
            a.scope === "club" ? -1 : b.scope === "club" ? 1 : 0,
        );
        return {
            guides,
            pending: guides.some((guide) =>
                guide.steps.some((s) => !guide.completedStepIds.includes(s.id)),
            ),
            teams: Array.from(groups.values()).map((g) => ({
                pk: g.pk,
                name: g.attributes.friendlyName || g.name,
                parentPk: g.parentPk,
                hasGuide: guides.some((guide) => guide.scope === g.pk),
            })),
        };
    }

    async completeStep(userPk: number, scope: string, stepId: string) {
        await this.liveUser(userPk);
        if (
            scope !== "club" &&
            !(await this.membershipScopes(userPk)).has(scope)
        )
            throw new ResourceAccessError(
                403,
                "You are no longer a member of this team.",
            );
        const result = await OnboardingAssignment.updateOne(
            { userPk, scope, "steps.id": stepId },
            { $addToSet: { completedStepIds: stepId } },
        );
        if (!result.matchedCount)
            throw new CustomValidationError(
                404,
                "This step is not assigned to you.",
            );
    }
}
