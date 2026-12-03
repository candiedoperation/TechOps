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

import { useEffect, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { CircleCheck, Github, Linkedin, SearchX } from "lucide-react";
import { PEOPLEPORTAL_SERVER_ENDPOINT } from "@/commons/config";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import {
    firstName,
    formatDate,
    initialsOf,
    seasonLabel,
    teamLabel,
    teamTypeLabel,
    termRange,
    type PublicPortfolio,
} from "@/lib/portfolio";

type LoadState =
    | { status: "loading" }
    | { status: "notfound" }
    | { status: "error" }
    | { status: "ready"; portfolio: PublicPortfolio };

/* Design values with no theme token or Tailwind equivalent */
const SURFACE = "bg-[#111113]";
const PROVENANCE = "bg-[#0b1d14]";
/* Member links leave the site and are not endorsed by it */
const EXTERNAL_REL = "noopener noreferrer nofollow";

/**
 * Public, club-verified member portfolio (#150). Rendered outside the
 * dashboard and without sign-in, so it shows only what the public portfolio
 * endpoint returns for members who opted in. Always dark.
 */
export function MemberPortfolio() {
    const { username = "" } = useParams();
    const [state, setState] = useState<LoadState>({ status: "loading" });

    useEffect(() => {
        let cancelled = false;
        setState({ status: "loading" });

        fetch(
            `${PEOPLEPORTAL_SERVER_ENDPOINT}/api/portfolio/${encodeURIComponent(username)}`,
        )
            .then(async (res) => {
                if (cancelled) return;
                if (res.status === 404) return setState({ status: "notfound" });
                if (!res.ok) throw new Error(res.statusText);
                const portfolio: PublicPortfolio = await res.json();
                if (!cancelled) setState({ status: "ready", portfolio });
            })
            .catch(() => {
                if (!cancelled) setState({ status: "error" });
            });

        return () => {
            cancelled = true;
        };
    }, [username]);

    return (
        <main className="dark min-h-full w-full overflow-y-auto bg-zinc-950 font-[Inter,ui-sans-serif,system-ui,sans-serif] text-zinc-100 antialiased">
            <div className="mx-auto flex w-full max-w-[880px] flex-col gap-7 px-5 py-8 md:py-12">
                <TopRow username={username} />

                {state.status === "loading" && (
                    <div className="flex flex-col gap-7" aria-busy="true">
                        <div className="flex items-center gap-5">
                            <Skeleton className="size-26 rounded-full bg-zinc-800" />
                            <div className="flex flex-col gap-2">
                                <Skeleton className="h-9 w-64 bg-zinc-800" />
                                <Skeleton className="h-4 w-28 bg-zinc-800" />
                            </div>
                        </div>
                        <Skeleton className="h-48 w-full rounded-2xl bg-zinc-800" />
                    </div>
                )}

                {(state.status === "notfound" || state.status === "error") && (
                    <div className="flex flex-col items-center gap-3 py-20 text-center">
                        <SearchX className="size-10 text-zinc-500" />
                        <h1 className="text-xl font-semibold">
                            {state.status === "notfound"
                                ? "Portfolio not found"
                                : "Couldn't load this portfolio"}
                        </h1>
                        <p className="max-w-sm text-sm text-zinc-400">
                            {state.status === "notfound"
                                ? "This portfolio doesn't exist or isn't public."
                                : "Something went wrong. Please try again later."}
                        </p>
                    </div>
                )}

                {state.status === "ready" && (
                    <PortfolioContent portfolio={state.portfolio} />
                )}
            </div>
        </main>
    );
}

function TopRow({ username }: { username: string }) {
    return (
        <div className="flex items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-2.5">
                <span
                    aria-hidden="true"
                    className="size-5 shrink-0 rounded-md bg-rose-500"
                />
                <span className="truncate text-sm">
                    <span className="font-semibold">App Dev Club</span>{" "}
                    <span className="text-zinc-400">People Portal</span>
                </span>
            </div>
            <span className="max-w-[50%] truncate rounded-full border border-zinc-800 px-3 py-1 font-mono text-xs text-zinc-400">
                /u/{username}
            </span>
        </div>
    );
}

function SectionLabel({
    id,
    children,
    verified = false,
}: {
    id: string;
    children: ReactNode;
    verified?: boolean;
}) {
    return (
        <div className="mb-3 flex items-center gap-2">
            <h2
                id={id}
                className="text-xs font-medium tracking-wider text-zinc-400 uppercase"
            >
                {children}
            </h2>
            {verified && (
                <span className="rounded-full border border-green-800 bg-green-950 px-2 py-0.5 text-[11px] font-medium text-green-400">
                    Verified
                </span>
            )}
        </div>
    );
}

function Pill({ children }: { children: ReactNode }) {
    return (
        <span className="rounded-full border border-zinc-800 px-2.5 py-0.5 text-xs whitespace-nowrap text-zinc-400">
            {children}
        </span>
    );
}

function PortfolioContent({ portfolio }: { portfolio: PublicPortfolio }) {
    const first = firstName(portfolio.name);
    const about = portfolio.about;
    const hasAbout = Boolean(
        about && (about.headline || about.githubUrl || about.linkedinUrl),
    );

    return (
        <article className="flex flex-col gap-7">
            <header className="flex flex-col items-center gap-5 text-center sm:flex-row sm:text-left">
                <Avatar className="size-26 shrink-0">
                    {portfolio.avatar && (
                        <AvatarImage
                            src={portfolio.avatar}
                            alt=""
                            className="object-cover"
                        />
                    )}
                    <AvatarFallback className="bg-linear-to-br from-blue-500 to-teal-400 text-3xl font-semibold text-white">
                        {initialsOf(portfolio.name)}
                    </AvatarFallback>
                </Avatar>
                <div className="flex min-w-0 flex-col items-center gap-2 sm:items-start">
                    <h1 className="text-[40px] leading-tight font-bold tracking-tight break-words">
                        {portfolio.name}
                    </h1>
                    <p className="font-mono text-sm break-all text-zinc-400">
                        @{portfolio.username}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-green-800 bg-green-950 px-3 py-1 text-sm font-medium text-green-400">
                            <CircleCheck
                                className="size-4"
                                aria-hidden="true"
                            />
                            Verified by App Dev Club
                        </span>
                        {portfolio.isAlumni && <Pill>Alumni</Pill>}
                    </div>
                </div>
            </header>

            <div
                className={`flex flex-col gap-2 rounded-xl border border-green-900 ${PROVENANCE} px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-6`}
            >
                <p className="text-pretty text-zinc-300">
                    This record is issued by App Dev Club from its own People
                    Portal records. The member can choose what to show, but
                    cannot add or change a role, project or award.
                </p>
                <p className="shrink-0 text-green-300">
                    Synced {formatDate(portfolio.syncedAt)}
                </p>
            </div>

            <section aria-labelledby="portfolio-record">
                <SectionLabel id="portfolio-record" verified>
                    Club record
                </SectionLabel>
                <div
                    className={`rounded-2xl border border-zinc-800 ${SURFACE}`}
                >
                    {portfolio.roles.length === 0 ? (
                        <p className="p-5 text-sm text-zinc-400">
                            No roles to show yet.
                        </p>
                    ) : (
                        <ol className="divide-y divide-zinc-800">
                            {portfolio.roles.map((role, index) => (
                                <li
                                    key={`${teamLabel(role)}-${role.roleTitle}-${role.seasonType}-${role.seasonYear}-${index}`}
                                    className="grid grid-cols-[88px_1fr] items-center gap-x-4 gap-y-2 p-5 sm:grid-cols-[140px_1fr_auto]"
                                >
                                    <p className="text-xs font-medium tracking-wider text-zinc-400 uppercase">
                                        {role.current ? (
                                            <span className="inline-flex items-center gap-1.5 text-green-400">
                                                <span
                                                    aria-hidden="true"
                                                    className="size-2 rounded-full bg-green-400"
                                                />
                                                Ongoing
                                            </span>
                                        ) : (
                                            seasonLabel(
                                                role.seasonType,
                                                role.seasonYear,
                                            )
                                        )}
                                    </p>
                                    <div className="min-w-0">
                                        <p className="text-lg font-semibold break-words">
                                            {role.roleTitle}
                                        </p>
                                        <p className="text-sm break-words text-zinc-400">
                                            {teamLabel(role)}
                                        </p>
                                    </div>
                                    <div className="col-start-2 sm:col-start-auto">
                                        <Pill>
                                            {teamTypeLabel(role.teamType)}
                                        </Pill>
                                    </div>
                                </li>
                            ))}
                        </ol>
                    )}
                </div>
            </section>

            {portfolio.awards.length > 0 && (
                <section aria-labelledby="portfolio-awards">
                    <SectionLabel id="portfolio-awards" verified>
                        Awards
                    </SectionLabel>
                    <ul
                        className={`divide-y divide-zinc-800 rounded-2xl border border-zinc-800 ${SURFACE}`}
                    >
                        {portfolio.awards.map((award, index) => (
                            <li
                                key={`${award.title}-${award.awardedOn}-${index}`}
                                className="flex flex-col gap-1 p-5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-6"
                            >
                                <div className="min-w-0">
                                    <p className="font-semibold break-words">
                                        {award.title}
                                    </p>
                                    {award.reason && (
                                        <p className="truncate text-sm text-zinc-400">
                                            {award.reason}
                                        </p>
                                    )}
                                </div>
                                <p className="shrink-0 text-sm text-zinc-400">
                                    {formatDate(award.awardedOn)}
                                </p>
                            </li>
                        ))}
                    </ul>
                </section>
            )}

            {portfolio.projects.length > 0 && (
                <section aria-labelledby="portfolio-projects">
                    <SectionLabel id="portfolio-projects">
                        Projects
                    </SectionLabel>
                    <ul className="grid gap-3 sm:grid-cols-2">
                        {portfolio.projects.map((project) => (
                            <li
                                key={project.name}
                                className={`flex flex-col gap-1 rounded-2xl border border-zinc-800 ${SURFACE} p-5`}
                            >
                                <p className="font-semibold break-words">
                                    {project.name}
                                </p>
                                <p className="text-sm text-zinc-400">
                                    {termRange(project)}
                                </p>
                                <p className="text-sm text-zinc-300">
                                    {project.roles.join(", ")}
                                </p>
                            </li>
                        ))}
                    </ul>
                </section>
            )}

            {hasAbout && about && (
                <section
                    aria-labelledby="portfolio-about"
                    className="flex flex-col gap-3 rounded-2xl border border-dashed border-zinc-700 p-5"
                >
                    <div className="flex flex-wrap items-center gap-2">
                        <h2
                            id="portfolio-about"
                            className="text-xs font-medium tracking-wider text-zinc-400 uppercase"
                        >
                            From {first}
                        </h2>
                        <span className="rounded-full border border-dashed border-zinc-700 px-2 py-0.5 text-[11px] text-zinc-400">
                            Written by the member, not verified by the club
                        </span>
                    </div>
                    {about.headline && (
                        <p className="text-base break-words text-zinc-200">
                            {about.headline}
                        </p>
                    )}
                    {(about.githubUrl || about.linkedinUrl) && (
                        <div className="flex flex-wrap gap-2">
                            {about.githubUrl && (
                                <a
                                    href={about.githubUrl}
                                    target="_blank"
                                    rel={EXTERNAL_REL}
                                    className="inline-flex min-h-11 items-center gap-2 rounded-full border border-zinc-700 px-4 text-sm text-zinc-200 hover:bg-zinc-900"
                                >
                                    <Github className="size-4" aria-hidden />
                                    GitHub
                                </a>
                            )}
                            {about.linkedinUrl && (
                                <a
                                    href={about.linkedinUrl}
                                    target="_blank"
                                    rel={EXTERNAL_REL}
                                    className="inline-flex min-h-11 items-center gap-2 rounded-full border border-zinc-700 px-4 text-sm text-zinc-200 hover:bg-zinc-900"
                                >
                                    <Linkedin className="size-4" aria-hidden />
                                    LinkedIn
                                </a>
                            )}
                        </div>
                    )}
                </section>
            )}

            <footer className="flex flex-col gap-1 border-t border-zinc-800 pt-5 text-xs text-zinc-400 sm:flex-row sm:justify-between sm:gap-6">
                <p>
                    Roles and projects come from App Dev Club's People Portal
                    records.
                </p>
                <p>Page visible because {first} turned it on.</p>
            </footer>
        </article>
    );
}
