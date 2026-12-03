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

import { promises as fs } from "node:fs";
import type { Request, Response } from "express";
import { PublicPortfolioResponse } from "./portfolio";
import { logger } from "./logger";

const log = logger.child({ component: "portfolio-share" });

const GENERIC_TITLE = "App Dev Club People Portal";
const GENERIC_DESCRIPTION =
    "Verified member portfolios from App Dev Club's People Portal.";
const SHARE_MARKER = "data-portfolio-share";

/** Escapes text for use in HTML content and double-quoted attributes. */
export function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

/** "Tech Lead at People Portal · Developer at Terp Planner" */
export function shareDescription(portfolio: PublicPortfolioResponse): string {
    const current = portfolio.roles.filter((r) => r.current);
    if (current.length === 0)
        return portfolio.roles.length > 0
            ? `App Dev Club alumni. Verified record of ${portfolio.roles.length} club role${portfolio.roles.length === 1 ? "" : "s"}.`
            : "Verified App Dev Club member record.";
    return current
        .slice(0, 3)
        .map(
            (r) =>
                `${r.roleTitle} at ${r.teamName}${r.subteamName ? ` (${r.subteamName})` : ""}`,
        )
        .join(" · ");
}

/**
 * The share-preview tags for a portfolio page. A missing or private page
 * gets generic tags with no member data, identical for both.
 */
export function buildShareMeta(
    portfolio: PublicPortfolioResponse | null,
    pageUrl: string | null,
): { title: string; tags: string } {
    const title = portfolio
        ? `${portfolio.name} · Verified by App Dev Club`
        : GENERIC_TITLE;
    const description = portfolio
        ? shareDescription(portfolio)
        : GENERIC_DESCRIPTION;

    const meta: [string, string, string][] = [
        ["name", "description", description],
        ["property", "og:type", portfolio ? "profile" : "website"],
        ["property", "og:site_name", "App Dev Club"],
        ["property", "og:title", title],
        ["property", "og:description", description],
        ["name", "twitter:card", "summary"],
        ["name", "twitter:title", title],
        ["name", "twitter:description", description],
    ];
    if (portfolio && pageUrl) meta.push(["property", "og:url", pageUrl]);

    const tags = meta
        .map(
            ([attr, key, content]) =>
                `<meta ${attr}="${escapeHtml(key)}" content="${escapeHtml(content)}" ${SHARE_MARKER} />`,
        )
        .join("\n    ");
    return { title, tags };
}

/** Puts the tags and title into the app's index.html head. */
export function injectShareMeta(
    html: string,
    share: { title: string; tags: string },
): string {
    const titleTag = `<title>${escapeHtml(share.title)}</title>`;
    const withTitle = /<title>[\s\S]*?<\/title>/i.test(html)
        ? html.replace(/<title>[\s\S]*?<\/title>/i, () => titleTag)
        : html.replace(/<\/head>/i, () => `    ${titleTag}\n</head>`);
    return withTitle.replace(/<\/head>/i, () => `    ${share.tags}\n  </head>`);
}

/**
 * Serves the app shell for /u/:username with share-preview tags. The page
 * loads without sign-in; the status and markup for a private or missing
 * member are identical, matching the API's single 404.
 */
export function portfolioPageHandler(options: {
    indexHtmlPath: string;
    baseUrl: string | undefined;
    load: (username: string) => Promise<PublicPortfolioResponse | null>;
}) {
    return async (req: Request, res: Response) => {
        const raw = (req.params as { username?: string }).username ?? "";
        let html: string;
        try {
            html = await fs.readFile(options.indexHtmlPath, "utf8");
        } catch (e) {
            log.error({ err: e }, "Portfolio page shell missing");
            res.status(500).send("Not available");
            return;
        }

        let portfolio: PublicPortfolioResponse | null = null;
        try {
            portfolio = await options.load(raw);
        } catch (e) {
            /* An outage still serves the page; the app shows its own error */
            log.warn({ err: e }, "Portfolio share lookup failed");
        }

        const pageUrl =
            portfolio && options.baseUrl
                ? `${options.baseUrl.replace(/\/$/, "")}/u/${encodeURIComponent(portfolio.username)}`
                : null;
        res.set("Cache-Control", "no-store");
        res.type("html").send(
            injectShareMeta(html, buildShareMeta(portfolio, pageUrl)),
        );
    };
}
