/**
  People Portal UI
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

/* Mirrors the server's PublicPortfolioResponse (#150) */
export interface PortfolioRole {
    teamName: string;
    subteamName?: string;
    roleTitle: string;
    teamType: string;
    seasonType: string;
    seasonYear: number;
    /* Held now */
    current: boolean;
}

export interface PortfolioProject {
    name: string;
    firstSeasonType: string;
    firstSeasonYear: number;
    lastSeasonType: string;
    lastSeasonYear: number;
    roles: string[];
}

export interface PortfolioAward {
    title: string;
    reason?: string;
    /* YYYY-MM-DD */
    awardedOn: string;
}

export interface PortfolioAbout {
    headline?: string;
    githubUrl?: string;
    linkedinUrl?: string;
}

export interface PublicPortfolio {
    username: string;
    name: string;
    avatar: string;
    isAlumni: boolean;
    syncedAt: string;
    roles: PortfolioRole[];
    awards: PortfolioAward[];
    projects: PortfolioProject[];
    about?: PortfolioAbout;
}

export interface PortfolioSettings {
    isPublic: boolean;
    hiddenRoleIds: string[];
    hiddenAwardIds: string[];
    headline?: string;
    githubUrl?: string;
    linkedinUrl?: string;
}

/* GET /api/portfolio/me/settings */
export interface PortfolioSettingsView {
    settings: PortfolioSettings;
    roles: (PortfolioRole & { id: string })[];
    awards: (PortfolioAward & { id: string })[];
}

export const HEADLINE_MAX = 160;

/** "Fall 2025", or "Ongoing" for rolling (service) teams with no season. */
export function seasonLabel(seasonType: string, seasonYear: number): string {
    const season = (seasonType ?? "").toUpperCase();
    if ((season !== "FALL" && season !== "SPRING") || !seasonYear)
        return "Ongoing";
    return `${season === "FALL" ? "Fall" : "Spring"} ${seasonYear}`;
}

/** "Fall 2025 – Spring 2026", or one season when they match. */
export function termRange(project: PortfolioProject): string {
    const first = seasonLabel(project.firstSeasonType, project.firstSeasonYear);
    const last = seasonLabel(project.lastSeasonType, project.lastSeasonYear);
    return first === last ? first : `${first} – ${last}`;
}

/** "People Portal · Engineering" for a subteam role. */
export function teamLabel(role: {
    teamName: string;
    subteamName?: string;
}): string {
    return role.subteamName
        ? `${role.teamName} · ${role.subteamName}`
        : role.teamName;
}

/** The pill on each club record row. */
export function teamTypeLabel(teamType: string): string {
    switch ((teamType ?? "").toUpperCase()) {
        case "PROJECT":
            return "Project team";
        case "SERVICE":
            return "Service team";
        case "CORPORATE":
            return "Corporate team";
        case "BOOTCAMP":
            return "Bootcamp";
        default:
            return "Team";
    }
}

export function firstName(name: string): string {
    return name.trim().split(/\s+/)[0] || name;
}

export function initialsOf(name: string): string {
    return name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]!.toUpperCase())
        .join("");
}

/** "Apr 30, 2026" for a YYYY-MM-DD date or an ISO timestamp, in UTC. */
export function formatDate(value: string): string {
    const date = new Date(
        /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value,
    );
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
    });
}

/** The public page address for a username, absolute for sharing. */
export function portfolioUrl(username: string, origin: string): string {
    return `${origin}/u/${encodeURIComponent(username)}`;
}
