import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { MemberPortfolio } from "./MemberPortfolio";

const PORTFOLIO = {
    username: "ada",
    name: "Ada Lovelace",
    avatar: "",
    isAlumni: false,
    syncedAt: "2026-12-03T15:00:00.000Z",
    roles: [
        {
            teamName: "Terp Planner",
            roleTitle: "Developer",
            teamType: "PROJECT",
            seasonType: "FALL",
            seasonYear: 2026,
            current: true,
        },
        {
            teamName: "People Portal",
            subteamName: "Engineering",
            roleTitle: "Tech Lead",
            teamType: "PROJECT",
            seasonType: "SPRING",
            seasonYear: 2026,
            current: false,
        },
        {
            teamName: "Tech Ops",
            roleTitle: "Engineer",
            teamType: "SERVICE",
            seasonType: "ROLLING",
            seasonYear: 2024,
            current: false,
        },
    ],
    awards: [
        {
            title: "Best Demo",
            reason: "Shipped the portfolio page",
            awardedOn: "2026-04-30",
        },
    ],
    projects: [
        {
            name: "People Portal",
            firstSeasonType: "FALL",
            firstSeasonYear: 2025,
            lastSeasonType: "SPRING",
            lastSeasonYear: 2026,
            roles: ["Developer", "Tech Lead"],
        },
    ],
    about: {
        headline: "Builds <b>tools</b> for clubs",
        githubUrl: "https://github.com/ada",
        linkedinUrl: "https://www.linkedin.com/in/ada",
    },
};

const respondWith = (status: number, body?: unknown) =>
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({
            ok: status >= 200 && status < 300,
            status,
            statusText: String(status),
            json: async () => body,
        })),
    );

const renderAt = (path: string) =>
    render(
        <MemoryRouter initialEntries={[path]}>
            <Routes>
                <Route path="/u/:username" element={<MemberPortfolio />} />
            </Routes>
        </MemoryRouter>,
    );

const ready = () =>
    waitFor(() =>
        expect(
            screen.getByText("Verified by App Dev Club"),
        ).toBeInTheDocument(),
    );

afterEach(() => vi.unstubAllGlobals());

describe("MemberPortfolio", () => {
    it("asks the public endpoint for the username in the URL", async () => {
        respondWith(200, PORTFOLIO);
        renderAt("/u/ada");
        await ready();
        expect(fetch).toHaveBeenCalledWith("/api/portfolio/ada");
        expect(screen.getByText("/u/ada")).toBeInTheDocument();
        expect(screen.getByText("@ada")).toBeInTheDocument();
    });

    it("shows the club record with terms, teams and team-type pills", async () => {
        respondWith(200, PORTFOLIO);
        renderAt("/u/ada");
        await ready();

        const record = screen.getByRole("region", { name: "Club record" });
        const rows = within(record).getAllByRole("listitem");
        expect(rows).toHaveLength(3);
        /* The current role reads Ongoing instead of its season */
        expect(rows[0]).toHaveTextContent("Ongoing");
        expect(rows[0]).not.toHaveTextContent("Fall 2026");
        expect(rows[1]).toHaveTextContent("Spring 2026");
        expect(rows[1]).toHaveTextContent("People Portal · Engineering");
        expect(rows[1]).toHaveTextContent("Project team");
        expect(rows[2]).toHaveTextContent("Service team");
    });

    it("shows the provenance strip with the sync date", async () => {
        respondWith(200, PORTFOLIO);
        renderAt("/u/ada");
        await ready();
        expect(
            screen.getByText(/This record is issued by App Dev Club/),
        ).toBeInTheDocument();
        expect(screen.getByText("Synced Dec 3, 2026")).toBeInTheDocument();
    });

    it("shows awards and project cards with term range and roles", async () => {
        respondWith(200, PORTFOLIO);
        renderAt("/u/ada");
        await ready();

        const awards = screen.getByRole("region", { name: "Awards" });
        expect(awards).toHaveTextContent("Best Demo");
        expect(awards).toHaveTextContent("Shipped the portfolio page");
        expect(awards).toHaveTextContent("Apr 30, 2026");

        const projects = screen.getByRole("region", { name: "Projects" });
        expect(projects).toHaveTextContent("Fall 2025 – Spring 2026");
        expect(projects).toHaveTextContent("Developer, Tech Lead");
    });

    it("labels the member-written section, escapes it, and marks its links", async () => {
        respondWith(200, PORTFOLIO);
        renderAt("/u/ada");
        await ready();

        const about = screen.getByRole("region", { name: "From Ada" });
        expect(about).toHaveTextContent(
            "Written by the member, not verified by the club",
        );
        /* Rendered as text, never as markup */
        expect(about).toHaveTextContent("Builds <b>tools</b> for clubs");
        expect(about.querySelector("b")).toBeNull();

        for (const name of ["GitHub", "LinkedIn"]) {
            const link = within(about).getByRole("link", { name });
            expect(link).toHaveAttribute("rel", "noopener noreferrer nofollow");
            expect(link).toHaveAttribute("target", "_blank");
        }
        expect(
            screen.getByText("Page visible because Ada turned it on."),
        ).toBeInTheDocument();
    });

    it("hides the member-written section when nothing was written", async () => {
        respondWith(200, { ...PORTFOLIO, about: undefined, awards: [] });
        renderAt("/u/ada");
        await ready();
        expect(
            screen.queryByRole("region", { name: "From Ada" }),
        ).not.toBeInTheDocument();
        expect(
            screen.queryByRole("region", { name: "Awards" }),
        ).not.toBeInTheDocument();
    });

    it("shows the Alumni tag only for members with no current team", async () => {
        respondWith(200, PORTFOLIO);
        const { unmount } = renderAt("/u/ada");
        await ready();
        expect(screen.queryByText("Alumni")).not.toBeInTheDocument();
        unmount();

        respondWith(200, { ...PORTFOLIO, isAlumni: true });
        renderAt("/u/ada");
        await ready();
        expect(screen.getByText("Alumni")).toBeInTheDocument();
    });

    it("shows a plain not-found state for a private or missing member", async () => {
        respondWith(404, { message: "Portfolio not found" });
        renderAt("/u/someone");

        await waitFor(() =>
            expect(screen.getByText("Portfolio not found")).toBeInTheDocument(),
        );
        expect(
            screen.queryByText("Verified by App Dev Club"),
        ).not.toBeInTheDocument();
    });

    it("tells a server failure apart from not-found", async () => {
        respondWith(500);
        renderAt("/u/ada");

        await waitFor(() =>
            expect(
                screen.getByText("Couldn't load this portfolio"),
            ).toBeInTheDocument(),
        );
    });

    it("encodes unusual usernames before requesting them", async () => {
        respondWith(404);
        renderAt("/u/a%2Fb");

        await waitFor(() => expect(fetch).toHaveBeenCalled());
        expect(fetch).toHaveBeenCalledWith("/api/portfolio/a%2Fb");
    });
});
