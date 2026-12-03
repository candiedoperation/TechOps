import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PortfolioSettingsCard } from "./PortfolioSettingsCard";

const ROLES = [
    {
        id: "techops",
        teamName: "Tech Ops",
        roleTitle: "Engineer",
        teamType: "SERVICE",
        seasonType: "ROLLING",
        seasonYear: 2024,
        current: true,
    },
    {
        id: "hist-1",
        teamName: "People Portal",
        subteamName: "Engineering",
        roleTitle: "Tech Lead",
        teamType: "PROJECT",
        seasonType: "SPRING",
        seasonYear: 2026,
        current: false,
    },
];

const AWARDS = [{ id: "award-1", title: "Best Demo", awardedOn: "2026-04-30" }];

type Settings = {
    isPublic: boolean;
    hiddenRoleIds: string[];
    hiddenAwardIds: string[];
    headline?: string;
    githubUrl?: string;
    linkedinUrl?: string;
};

let serverState: Settings;
let rejectNext: { status: number; message: string } | null;

/* GET returns the view; PATCH echoes the saved settings, as the server does */
beforeEach(() => {
    serverState = { isPublic: false, hiddenRoleIds: [], hiddenAwardIds: [] };
    rejectNext = null;
    vi.stubGlobal(
        "fetch",
        vi.fn(async (_url: string, init?: RequestInit) => {
            if (!init?.method || init.method === "GET")
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        settings: serverState,
                        roles: ROLES,
                        awards: AWARDS,
                    }),
                };
            if (rejectNext) {
                const r = rejectNext;
                rejectNext = null;
                return {
                    ok: false,
                    status: r.status,
                    json: async () => ({ message: r.message }),
                };
            }
            serverState = { ...serverState, ...JSON.parse(String(init.body)) };
            return { ok: true, status: 200, json: async () => serverState };
        }),
    );
});
afterEach(() => vi.unstubAllGlobals());

const lastRequest = () => {
    const calls = vi.mocked(fetch).mock.calls;
    const [url, init] = calls[calls.length - 1]!;
    return { url, init: init!, body: JSON.parse(String(init!.body)) };
};

const renderCard = async (settings?: Partial<Settings>) => {
    if (settings) serverState = { ...serverState, ...settings };
    render(<PortfolioSettingsCard username="ada" />);
    await waitFor(() =>
        expect(
            screen.getByRole("switch", { name: /Engineer · Tech Ops/ }),
        ).toBeInTheDocument(),
    );
};

const mainSwitch = () =>
    screen.getByRole("switch", { name: "Public portfolio" });

describe("PortfolioSettingsCard", () => {
    it("loads the member's own settings and is off by default", async () => {
        await renderCard();
        expect(fetch).toHaveBeenCalledWith("/api/portfolio/me/settings", {
            credentials: "include",
        });
        expect(mainSwitch()).not.toBeChecked();
        expect(screen.getByLabelText("Portfolio link")).toHaveValue(
            `${window.location.origin}/u/ada`,
        );
        expect(
            screen.getByRole("button", { name: /Copy link/ }),
        ).toBeDisabled();
    });

    it("explains what is and isn't shown", async () => {
        await renderCard();
        expect(
            screen.getByText(/Anyone with the link sees:/),
        ).toBeInTheDocument();
        expect(
            screen.getByText(/Never shown:/).parentElement,
        ).toHaveTextContent(
            "email, phone, major, graduation date and your LinkedIn on file",
        );
        expect(
            screen.getByText(
                /You can hide them, but you can't add or edit them/,
            ),
        ).toBeInTheDocument();
    });

    it("keeps role and award switches visible but disabled while off", async () => {
        await renderCard();
        for (const name of [
            /Engineer · Tech Ops/,
            /Tech Lead · People Portal · Engineering/,
            /Best Demo/,
        ])
            expect(screen.getByRole("switch", { name })).toBeDisabled();
    });

    it("turning it on saves the setting and enables the item switches", async () => {
        const user = userEvent.setup();
        await renderCard();

        await user.click(mainSwitch());

        await waitFor(() =>
            expect(
                screen.getByRole("switch", { name: /Engineer · Tech Ops/ }),
            ).toBeEnabled(),
        );
        const { url, init, body } = lastRequest();
        expect(url).toBe("/api/portfolio/me/settings");
        expect(init.method).toBe("PATCH");
        expect(body).toEqual({ isPublic: true });
        expect(screen.getByRole("link", { name: /Open/ })).toHaveAttribute(
            "href",
            "/u/ada",
        );
    });

    it("hiding a history role sends its id and marks it hidden", async () => {
        const user = userEvent.setup();
        await renderCard({ isPublic: true });

        await user.click(
            screen.getByRole("switch", { name: /Tech Lead · People Portal/ }),
        );

        await waitFor(() =>
            expect(
                screen.getByText(/hidden from your page/),
            ).toBeInTheDocument(),
        );
        expect(lastRequest().body).toEqual({ hiddenRoleIds: ["hist-1"] });
    });

    it("hiding an award sends its id", async () => {
        const user = userEvent.setup();
        await renderCard({ isPublic: true });

        await user.click(screen.getByRole("switch", { name: /Best Demo/ }));

        await waitFor(() =>
            expect(lastRequest().body).toEqual({ hiddenAwardIds: ["award-1"] }),
        );
    });

    it("saves the member-written fields together", async () => {
        const user = userEvent.setup();
        await renderCard({ isPublic: true });

        const save = screen.getByRole("button", { name: "Save" });
        expect(save).toBeDisabled();
        await user.type(screen.getByLabelText("Headline"), "Builds tools");
        await user.type(
            screen.getByLabelText("GitHub URL"),
            "https://github.com/ada",
        );
        expect(screen.getByText("12/160")).toBeInTheDocument();
        await user.click(save);

        await waitFor(() =>
            expect(lastRequest().body).toEqual({
                headline: "Builds tools",
                githubUrl: "https://github.com/ada",
                linkedinUrl: "",
            }),
        );
        expect(screen.getByLabelText("Headline")).toHaveAttribute(
            "maxLength",
            "160",
        );
    });

    it("rolls back a change the server refuses", async () => {
        const user = userEvent.setup();
        await renderCard();
        rejectNext = { status: 400, message: "Nope" };

        await user.click(mainSwitch());

        await waitFor(() => expect(mainSwitch()).not.toBeChecked());
        expect(mainSwitch()).toBeEnabled();
    });
});
