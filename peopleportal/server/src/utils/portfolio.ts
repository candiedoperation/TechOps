/**
  People Portal Server
  Copyright (C) 2026  Atheesh Thirumalairajan

  This program is free software: you can redistribute it and/or modify
  it under the terms of the GNU General Public License as published by
  the Free Software Foundation, either version 3 of the License, or
  (at your option) any later version.

  This program is distributed in the hope that it will be useful,
  but WITHOUT ANY WARRANTY; without even the implied warranty of
  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
  GNU General Public License for more details.

  You should have received a copy of the GNU General Public License
  along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { randomUUID } from "node:crypto";
import {
    MemberAward,
    PortfolioSettings,
    RoleHistoryEntry,
    SeasonType,
    ServiceSeasonType,
    TeamMembershipBrief,
    TeamType,
} from "../clients/AuthentikClient/models";
import { CustomValidationError } from "./errors";
import { normalizeLinkedInProfileUrl } from "./linkedin";

/* Generous for a member's whole history, small enough to bound the payload */
export const PORTFOLIO_MAX_HIDDEN_ITEMS = 200;
export const PORTFOLIO_MAX_HISTORY = 100;
export const PORTFOLIO_MAX_AWARDS = 50;
export const PORTFOLIO_HEADLINE_MAX = 160;
export const PORTFOLIO_URL_MAX = 200;
export const AWARD_TITLE_MAX = 80;
export const AWARD_REASON_MAX = 200;

/* Group pks and generated ids (UUIDs) both fit */
const ITEM_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
/* Control characters (plain text here is a single line) and angle brackets,
   so stored text can never be read as markup by any renderer */
const NOT_PLAIN_TEXT = /[\u0000-\u001f\u007f<>]/;
const GITHUB_HOSTS = new Set(["github.com", "www.github.com"]);

/**
 * One role on a member's public portfolio. Built from a whitelist: nothing
 * here may identify or contact the member beyond what the page is for.
 */
export interface PortfolioRole {
    /* Root team display name, e.g. "People Portal" */
    teamName: string;
    /* Present when the role is held in a subteam, e.g. "Engineering" */
    subteamName?: string;
    roleTitle: string;
    teamType: TeamType;
    seasonType: SeasonType | ServiceSeasonType;
    seasonYear: number;
    /* Held now: a current membership in the current or a later season */
    current: boolean;
}

export interface PortfolioProject {
    name: string;
    firstSeasonType: SeasonType | ServiceSeasonType;
    firstSeasonYear: number;
    lastSeasonType: SeasonType | ServiceSeasonType;
    lastSeasonYear: number;
    /* Role titles held on the project, in the order first held */
    roles: string[];
}

export interface PortfolioAward {
    title: string;
    reason?: string;
    /* YYYY-MM-DD */
    awardedOn: string;
}

/* Member-written and not verified by the club */
export interface PortfolioAbout {
    headline?: string;
    githubUrl?: string;
    linkedinUrl?: string;
}

export interface PublicPortfolioResponse {
    username: string;
    name: string;
    avatar: string;
    /* No current team membership at all */
    isAlumni: boolean;
    /* When the server built this response, ISO 8601 */
    syncedAt: string;
    roles: PortfolioRole[];
    awards: PortfolioAward[];
    projects: PortfolioProject[];
    /* Absent when the member wrote nothing */
    about?: PortfolioAbout;
}

export interface UpdatePortfolioSettingsRequest {
    isPublic?: boolean;
    hiddenRoleIds?: string[];
    hiddenAwardIds?: string[];
    /* Empty string clears */
    headline?: string;
    githubUrl?: string;
    linkedinUrl?: string;
}

/* A role or award as the member sees it in their own settings */
export interface PortfolioSettingsRole extends PortfolioRole {
    id: string;
}

export interface PortfolioSettingsAward extends PortfolioAward {
    id: string;
}

export interface PortfolioSettingsResponse {
    settings: PortfolioSettings;
    roles: PortfolioSettingsRole[];
    awards: PortfolioSettingsAward[];
}

export interface GrantAwardRequest {
    title: string;
    reason?: string;
    /* YYYY-MM-DD */
    awardedOn: string;
}

function normalizeIdList(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    const ids = raw.filter(
        (id): id is string =>
            typeof id === "string" && ITEM_ID_PATTERN.test(id),
    );
    return [...new Set(ids)].slice(0, PORTFOLIO_MAX_HIDDEN_ITEMS);
}

/* Stored text is re-checked on read, so a value written around the API
   (straight into Authentik) still cannot reach the page unchecked */
function storedText(raw: unknown, max: number): string | undefined {
    if (typeof raw !== "string") return undefined;
    const value = raw.trim();
    if (!value || value.length > max || NOT_PLAIN_TEXT.test(value))
        return undefined;
    return value;
}

function storedHttpsUrl(
    raw: unknown,
    kind: "github" | "linkedin",
): string | undefined {
    if (typeof raw !== "string" || !raw) return undefined;
    try {
        return normalizeProfileUrl(raw, kind);
    } catch {
        return undefined;
    }
}

/**
 * Reads stored settings defensively. Anything missing or malformed means
 * private, because the safe failure for an opt-in page is "not shown".
 */
export function normalizePortfolioSettings(raw: unknown): PortfolioSettings {
    const value = (raw ?? {}) as Partial<PortfolioSettings>;
    const settings: PortfolioSettings = {
        isPublic: value.isPublic === true,
        hiddenRoleIds: normalizeIdList(value.hiddenRoleIds),
        hiddenAwardIds: normalizeIdList(value.hiddenAwardIds),
    };

    const headline = storedText(value.headline, PORTFOLIO_HEADLINE_MAX);
    if (headline) settings.headline = headline;
    const githubUrl = storedHttpsUrl(value.githubUrl, "github");
    if (githubUrl) settings.githubUrl = githubUrl;
    const linkedinUrl = storedHttpsUrl(value.linkedinUrl, "linkedin");
    if (linkedinUrl) settings.linkedinUrl = linkedinUrl;
    return settings;
}

/**
 * Validates one line of member- or lead-written plain text. Returns the
 * trimmed value, or "" for blank input when blank is allowed.
 */
export function validatePlainText(
    raw: unknown,
    max: number,
    label: string,
    { allowEmpty = true } = {},
): string {
    if (typeof raw !== "string")
        throw new CustomValidationError(400, `Invalid ${label}.`);
    const value = raw.trim();
    if (!value && !allowEmpty)
        throw new CustomValidationError(400, `${label} is required.`);
    if (value.length > max)
        throw new CustomValidationError(
            400,
            `${label} must be ${max} characters or fewer.`,
        );
    if (NOT_PLAIN_TEXT.test(value))
        throw new CustomValidationError(
            400,
            `${label} must be plain text on one line, without < or >.`,
        );
    return value;
}

/**
 * Validates a member-supplied profile link: https only, the expected site,
 * no credentials or port, bounded length. Returns the normalized URL or ""
 * for blank input. LinkedIn links are reduced to the /in/<handle> form.
 */
export function normalizeProfileUrl(
    raw: unknown,
    kind: "github" | "linkedin",
): string {
    const label = kind === "github" ? "GitHub link" : "LinkedIn link";
    if (typeof raw !== "string")
        throw new CustomValidationError(400, `Invalid ${label}.`);
    const value = raw.trim();
    if (!value) return "";
    if (value.length > PORTFOLIO_URL_MAX)
        throw new CustomValidationError(400, `${label} is too long.`);
    if (!/^https:\/\//i.test(value))
        throw new CustomValidationError(
            400,
            `${label} must start with https://`,
        );

    if (kind === "linkedin") {
        const normalized = normalizeLinkedInProfileUrl(value);
        if (!normalized)
            throw new CustomValidationError(
                400,
                "LinkedIn link must be a linkedin.com/in/ profile.",
            );
        return normalized;
    }

    let url: URL;
    try {
        url = new URL(value);
    } catch {
        throw new CustomValidationError(400, `Invalid ${label}.`);
    }
    const handle = url.pathname.match(/^\/([A-Za-z0-9-]{1,39})\/?$/);
    if (
        url.protocol !== "https:" ||
        !GITHUB_HOSTS.has(url.hostname.toLowerCase()) ||
        url.username ||
        url.password ||
        url.port ||
        url.search ||
        url.hash ||
        !handle
    )
        throw new CustomValidationError(
            400,
            "GitHub link must be a github.com/<username> profile.",
        );
    return `https://github.com/${handle[1]}`;
}

function validateIdListUpdate(raw: unknown): string[] {
    if (!Array.isArray(raw))
        throw new CustomValidationError(400, "Invalid hidden items.");
    if (raw.length > PORTFOLIO_MAX_HIDDEN_ITEMS)
        throw new CustomValidationError(400, "Too many hidden items.");
    for (const id of raw) {
        if (typeof id !== "string" || !ITEM_ID_PATTERN.test(id))
            throw new CustomValidationError(400, "Invalid hidden item.");
    }
    return [...new Set(raw as string[])];
}

/**
 * Applies a settings update on top of the current settings, validating it.
 * Fields left out of the update keep their current value; an empty string
 * clears a member-written field.
 */
export function applyPortfolioSettingsUpdate(
    current: PortfolioSettings,
    update: UpdatePortfolioSettingsRequest,
): PortfolioSettings {
    const next: PortfolioSettings = { ...current };

    if (update.isPublic !== undefined) {
        if (typeof update.isPublic !== "boolean")
            throw new CustomValidationError(400, "Invalid visibility value.");
        next.isPublic = update.isPublic;
    }
    if (update.hiddenRoleIds !== undefined)
        next.hiddenRoleIds = validateIdListUpdate(update.hiddenRoleIds);
    if (update.hiddenAwardIds !== undefined)
        next.hiddenAwardIds = validateIdListUpdate(update.hiddenAwardIds);

    const setOptional = (
        key: "headline" | "githubUrl" | "linkedinUrl",
        value: string,
    ) => {
        if (value) next[key] = value;
        else delete next[key];
    };
    if (update.headline !== undefined)
        setOptional(
            "headline",
            validatePlainText(
                update.headline,
                PORTFOLIO_HEADLINE_MAX,
                "Headline",
            ),
        );
    if (update.githubUrl !== undefined)
        setOptional(
            "githubUrl",
            normalizeProfileUrl(update.githubUrl, "github"),
        );
    if (update.linkedinUrl !== undefined)
        setOptional(
            "linkedinUrl",
            normalizeProfileUrl(update.linkedinUrl, "linkedin"),
        );

    return next;
}

/* Chronological position; ROLLING (service) roles have no season, so last */
function seasonRank(seasonType: string, seasonYear: number): number {
    const season = (seasonType ?? "").toUpperCase();
    if (season !== "FALL" && season !== "SPRING")
        return Number.MAX_SAFE_INTEGER;
    if (!Number.isFinite(seasonYear)) return Number.MAX_SAFE_INTEGER;
    return seasonYear * 2 + (season === "FALL" ? 1 : 0);
}

/* Spring runs January to July, Fall August to December */
function currentSeasonRank(now: Date): number {
    return seasonRank(
        now.getUTCMonth() >= 7 ? "FALL" : "SPRING",
        now.getUTCFullYear(),
    );
}

/** Reads stored role history defensively, dropping malformed entries. */
export function normalizeRoleHistory(raw: unknown): RoleHistoryEntry[] {
    if (!Array.isArray(raw)) return [];
    const entries: RoleHistoryEntry[] = [];
    for (const item of raw) {
        if (!item || typeof item !== "object") continue;
        const e = item as Partial<RoleHistoryEntry>;
        const teamName = storedText(e.teamName, 120);
        const roleTitle = storedText(e.roleTitle, 120);
        if (
            typeof e.id !== "string" ||
            !ITEM_ID_PATTERN.test(e.id) ||
            !teamName ||
            !roleTitle ||
            typeof e.teamType !== "string" ||
            typeof e.seasonType !== "string" ||
            typeof e.seasonYear !== "number"
        )
            continue;
        const entry: RoleHistoryEntry = {
            id: e.id,
            teamPk: typeof e.teamPk === "string" ? e.teamPk : "",
            teamName,
            roleTitle,
            teamType: e.teamType,
            seasonType: e.seasonType,
            seasonYear: e.seasonYear,
            endedAt: typeof e.endedAt === "string" ? e.endedAt : "",
        };
        const subteamName = storedText(e.subteamName, 120);
        if (subteamName) entry.subteamName = subteamName;
        entries.push(entry);
    }
    return entries;
}

/** Reads stored awards defensively, dropping malformed entries. */
export function normalizeAwards(raw: unknown): MemberAward[] {
    if (!Array.isArray(raw)) return [];
    const awards: MemberAward[] = [];
    for (const item of raw) {
        if (!item || typeof item !== "object") continue;
        const a = item as Partial<MemberAward>;
        const title = storedText(a.title, AWARD_TITLE_MAX);
        if (
            typeof a.id !== "string" ||
            !ITEM_ID_PATTERN.test(a.id) ||
            !title ||
            typeof a.awardedOn !== "string" ||
            !ISO_DATE_PATTERN.test(a.awardedOn) ||
            typeof a.teamPk !== "string"
        )
            continue;
        const award: MemberAward = {
            id: a.id,
            title,
            awardedOn: a.awardedOn,
            teamPk: a.teamPk,
            grantedByPk: Number(a.grantedByPk) || 0,
            grantedAt: typeof a.grantedAt === "string" ? a.grantedAt : "",
        };
        const reason = storedText(a.reason, AWARD_REASON_MAX);
        if (reason) award.reason = reason;
        awards.push(award);
    }
    return awards;
}

/**
 * Builds the history entry stored when a member leaves a team. Returns null
 * when there is no role to remember.
 */
export function makeRoleHistoryEntry(input: {
    teamPk: string;
    rootTeamName: string;
    subteamName?: string | undefined;
    roleTitle: string | undefined;
    teamType: TeamType;
    seasonType: SeasonType | ServiceSeasonType;
    seasonYear: number;
    endedAt: Date;
}): RoleHistoryEntry | null {
    if (!input.roleTitle || !input.roleTitle.trim() || !input.rootTeamName)
        return null;
    const entry: RoleHistoryEntry = {
        id: randomUUID(),
        teamPk: input.teamPk,
        teamName: input.rootTeamName,
        roleTitle: input.roleTitle.trim(),
        teamType: input.teamType,
        seasonType: input.seasonType,
        seasonYear: input.seasonYear,
        endedAt: input.endedAt.toISOString().slice(0, 10),
    };
    if (input.subteamName) entry.subteamName = input.subteamName;
    return entry;
}

/** Appends to stored history, keeping the newest entries within the cap. */
export function appendRoleHistory(
    existing: unknown,
    entry: RoleHistoryEntry,
): RoleHistoryEntry[] {
    return [...normalizeRoleHistory(existing), entry].slice(
        -PORTFOLIO_MAX_HISTORY,
    );
}

/**
 * Every role a member has held, each with the id its hide switch uses:
 * current memberships (keyed by group pk) and stored history (keyed by
 * entry id). A history entry that repeats a current role is dropped, so a
 * member removed and re-added shows the role once.
 */
export function collectMemberRoles(input: {
    roles: { [teamPk: string]: string } | undefined;
    memberships: TeamMembershipBrief[];
    roleHistory: unknown;
    now: Date;
}): PortfolioSettingsRole[] {
    const membershipByPk = new Map(input.memberships.map((m) => [m.pk, m]));
    const nowRank = currentSeasonRank(input.now);
    const collected: PortfolioSettingsRole[] = [];
    const seen = new Set<string>();
    const keyOf = (r: PortfolioRole) =>
        [
            r.teamName,
            r.subteamName ?? "",
            r.roleTitle,
            r.seasonType,
            r.seasonYear,
        ].join("|");

    for (const [teamPk, roleTitle] of Object.entries(input.roles ?? {})) {
        if (typeof roleTitle !== "string" || roleTitle.trim() === "") continue;
        const membership = membershipByPk.get(teamPk);
        if (!membership || membership.flaggedForDeletion) continue;

        const isSubteam = Boolean(membership.parent);
        const rootName = isSubteam
            ? membership.parentFriendlyName || membership.parentName
            : membership.friendlyName;
        if (!rootName) continue;

        const role: PortfolioSettingsRole = {
            id: teamPk,
            teamName: rootName,
            roleTitle,
            teamType: membership.teamType,
            seasonType: membership.seasonType,
            seasonYear: membership.seasonYear,
            current:
                seasonRank(membership.seasonType, membership.seasonYear) >=
                nowRank,
        };
        if (isSubteam && membership.friendlyName)
            role.subteamName = membership.friendlyName;
        seen.add(keyOf(role));
        collected.push(role);
    }

    for (const entry of normalizeRoleHistory(input.roleHistory)) {
        const role: PortfolioSettingsRole = {
            id: entry.id,
            teamName: entry.teamName,
            roleTitle: entry.roleTitle,
            teamType: entry.teamType,
            seasonType: entry.seasonType,
            seasonYear: entry.seasonYear,
            current: false,
        };
        if (entry.subteamName) role.subteamName = entry.subteamName;
        const key = keyOf(role);
        if (seen.has(key)) continue;
        seen.add(key);
        collected.push(role);
    }

    /* Current first, then newest season first */
    collected.sort(
        (a, b) =>
            Number(b.current) - Number(a.current) ||
            seasonRank(b.seasonType, b.seasonYear) -
                seasonRank(a.seasonType, a.seasonYear) ||
            a.teamName.localeCompare(b.teamName),
    );
    return collected;
}

/* Field by field, so stored grant metadata never reaches a response */
export function publicAward(award: MemberAward): PortfolioAward {
    const out: PortfolioAward = {
        title: award.title,
        awardedOn: award.awardedOn,
    };
    if (award.reason) out.reason = award.reason;
    return out;
}

export function sortAwards<T extends { awardedOn: string }>(awards: T[]): T[] {
    return [...awards].sort((a, b) => b.awardedOn.localeCompare(a.awardedOn));
}

/**
 * Builds the public portfolio. Hidden roles and awards are left out
 * entirely, and a project is built only from visible roles.
 *
 * The output is assembled field by field rather than by spreading the input,
 * so a new attribute added to users or teams later cannot leak here.
 */
export function buildPublicPortfolio(input: {
    username: string;
    name: string;
    avatar: string;
    roles: { [teamPk: string]: string } | undefined;
    memberships: TeamMembershipBrief[];
    roleHistory: unknown;
    awards: unknown;
    settings: PortfolioSettings;
    now: Date;
}): PublicPortfolioResponse {
    const all = collectMemberRoles(input);
    const hiddenRoles = new Set(input.settings.hiddenRoleIds);
    const hiddenAwards = new Set(input.settings.hiddenAwardIds);

    const roles: PortfolioRole[] = all
        .filter((r) => !hiddenRoles.has(r.id))
        .map((r) => {
            const role: PortfolioRole = {
                teamName: r.teamName,
                roleTitle: r.roleTitle,
                teamType: r.teamType,
                seasonType: r.seasonType,
                seasonYear: r.seasonYear,
                current: r.current,
            };
            if (r.subteamName) role.subteamName = r.subteamName;
            return role;
        });

    /* One card per project team, spanning the seasons of its visible roles */
    const projectsByName = new Map<string, PortfolioProject>();
    for (const role of [...roles].reverse()) {
        if (role.teamType !== TeamType.PROJECT) continue;
        const project = projectsByName.get(role.teamName);
        if (!project) {
            projectsByName.set(role.teamName, {
                name: role.teamName,
                firstSeasonType: role.seasonType,
                firstSeasonYear: role.seasonYear,
                lastSeasonType: role.seasonType,
                lastSeasonYear: role.seasonYear,
                roles: [role.roleTitle],
            });
            continue;
        }
        const rank = seasonRank(role.seasonType, role.seasonYear);
        if (
            rank < seasonRank(project.firstSeasonType, project.firstSeasonYear)
        ) {
            project.firstSeasonType = role.seasonType;
            project.firstSeasonYear = role.seasonYear;
        }
        if (rank > seasonRank(project.lastSeasonType, project.lastSeasonYear)) {
            project.lastSeasonType = role.seasonType;
            project.lastSeasonYear = role.seasonYear;
        }
        if (!project.roles.includes(role.roleTitle))
            project.roles.push(role.roleTitle);
    }
    const projects = [...projectsByName.values()].sort(
        (a, b) =>
            seasonRank(b.lastSeasonType, b.lastSeasonYear) -
                seasonRank(a.lastSeasonType, a.lastSeasonYear) ||
            a.name.localeCompare(b.name),
    );

    const awards = sortAwards(
        normalizeAwards(input.awards).filter((a) => !hiddenAwards.has(a.id)),
    ).map(publicAward);

    const response: PublicPortfolioResponse = {
        username: input.username,
        name: input.name,
        avatar: input.avatar,
        isAlumni: !all.some((r) => r.current),
        syncedAt: input.now.toISOString(),
        roles,
        awards,
        projects,
    };

    const about: PortfolioAbout = {};
    if (input.settings.headline) about.headline = input.settings.headline;
    if (input.settings.githubUrl) about.githubUrl = input.settings.githubUrl;
    if (input.settings.linkedinUrl)
        about.linkedinUrl = input.settings.linkedinUrl;
    if (Object.keys(about).length > 0) response.about = about;

    return response;
}

/** Validates a grant request and builds the stored award. */
export function makeAward(
    request: GrantAwardRequest,
    grant: { teamPk: string; grantedByPk: number; now: Date },
): MemberAward {
    if (!request || typeof request !== "object")
        throw new CustomValidationError(400, "Invalid award.");
    const title = validatePlainText(request.title, AWARD_TITLE_MAX, "Title", {
        allowEmpty: false,
    });
    const reason =
        request.reason === undefined || request.reason === null
            ? ""
            : validatePlainText(request.reason, AWARD_REASON_MAX, "Reason");

    const awardedOn = request.awardedOn;
    const parsed =
        typeof awardedOn === "string" && ISO_DATE_PATTERN.test(awardedOn)
            ? new Date(`${awardedOn}T00:00:00Z`)
            : null;
    if (
        !parsed ||
        Number.isNaN(parsed.getTime()) ||
        parsed.toISOString().slice(0, 10) !== awardedOn
    )
        throw new CustomValidationError(400, "Invalid award date.");
    /* A day of slack for time zones ahead of UTC */
    if (parsed.getTime() > grant.now.getTime() + 24 * 60 * 60 * 1000)
        throw new CustomValidationError(
            400,
            "Award date can't be in the future.",
        );

    const award: MemberAward = {
        id: randomUUID(),
        title,
        awardedOn,
        teamPk: grant.teamPk,
        grantedByPk: grant.grantedByPk,
        grantedAt: grant.now.toISOString(),
    };
    if (reason) award.reason = reason;
    return award;
}
