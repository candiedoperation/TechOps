import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { MemberLanding, MemberWelcome } from "./MemberWelcome";
import { safeStepUrl } from "@/lib/onboarding";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
const initial = () => ({
    guides: [
        {
            scope: "club",
            title: "Club introduction",
            revision: 1,
            completedStepIds: [] as string[],
            steps: [
                {
                    id: "one",
                    title: "Meet the club",
                    body: "Find your team.",
                    url: "/org/teams",
                },
                {
                    id: "two",
                    title: "Next steps",
                    body: "Ask your lead for a first task.",
                },
            ],
        },
    ],
    pending: true,
    teams: [],
});
const response = (data: unknown, ok = true) => ({
    ok,
    status: ok ? 200 : 403,
    json: async () => data,
});
function page() {
    return render(
        <MemoryRouter>
            <MemberWelcome />
        </MemoryRouter>,
    );
}
beforeEach(() => {
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => response(initial())),
    );
});
afterEach(() => {
    vi.unstubAllGlobals();
});

describe("member orientation", () => {
    it("loads persisted progress and saves completion before advancing", async () => {
        const user = userEvent.setup();
        const state = initial();
        state.guides[0].completedStepIds = ["one"];
        vi.mocked(fetch).mockResolvedValue(response(state) as Response);
        page();
        expect(
            await screen.findByRole("heading", { name: "Next steps" }),
        ).toBeTruthy();
        await user.click(
            screen.getByRole("button", { name: "Mark complete and continue" }),
        );
        await waitFor(() =>
            expect(fetch).toHaveBeenCalledWith(
                expect.stringContaining("steps/complete"),
                expect.objectContaining({
                    method: "POST",
                    body: JSON.stringify({ scope: "club", stepId: "two" }),
                    credentials: "include",
                }),
            ),
        );
        expect(
            await screen.findByText("You're ready for your next step"),
        ).toBeTruthy();
    });
    it("does not mark failed requests complete", async () => {
        const user = userEvent.setup();
        vi.mocked(fetch).mockImplementation(
            async (url) =>
                response(
                    String(url).includes("complete")
                        ? { message: "Membership changed" }
                        : initial(),
                    !String(url).includes("complete"),
                ) as Response,
        );
        page();
        await screen.findByRole("heading", { name: "Meet the club" });
        await user.click(
            screen.getByRole("button", { name: "Mark complete and continue" }),
        );
        await waitFor(() =>
            expect(
                screen
                    .getByRole("button", { name: "Mark complete and continue" })
                    .hasAttribute("disabled"),
            ).toBe(false),
        );
        expect(
            screen.getByRole("heading", { name: "Meet the club" }),
        ).toBeTruthy();
        expect(
            screen.queryByText("You're ready for your next step"),
        ).toBeNull();
    });
    it("offers existing members an explicit opt-in", async () => {
        const user = userEvent.setup();
        vi.mocked(fetch).mockImplementation(
            async (_url, options) =>
                response(
                    options?.method === "POST"
                        ? initial()
                        : { guides: [], teams: [], pending: false },
                ) as Response,
        );
        page();
        await user.click(
            await screen.findByRole("button", {
                name: "Start club introduction",
            }),
        );
        expect(
            await screen.findByRole("heading", { name: "Meet the club" }),
        ).toBeTruthy();
    });
    it("shows an actionable error when loading fails", async () => {
        vi.mocked(fetch).mockResolvedValue(
            response(
                { message: "Cannot verify membership" },
                false,
            ) as Response,
        );
        page();
        expect(await screen.findByRole("alert")).toHaveTextContent(
            "Cannot verify membership",
        );
        expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    });
    it("routes pending members to welcome without intercepting other pages", async () => {
        vi.mocked(fetch).mockResolvedValue(
            response({ pending: true }) as Response,
        );
        render(
            <MemoryRouter>
                <Routes>
                    <Route path="/" element={<MemberLanding />} />
                    <Route
                        path="/welcome"
                        element={<p>Welcome destination</p>}
                    />
                </Routes>
            </MemoryRouter>,
        );
        expect(await screen.findByText("Welcome destination")).toBeTruthy();
    });
    it("leaves existing members at the directory", async () => {
        vi.mocked(fetch).mockResolvedValue(
            response({ pending: false }) as Response,
        );
        render(
            <MemoryRouter>
                <Routes>
                    <Route path="/" element={<MemberLanding />} />
                    <Route
                        path="/org/people"
                        element={<p>People destination</p>}
                    />
                </Routes>
            </MemoryRouter>,
        );
        expect(await screen.findByText("People destination")).toBeTruthy();
    });
    it("does not render script, protocol-relative or credential-bearing links", () => {
        for (const url of [
            "javascript:alert(1)",
            "data:text/html,x",
            "//bad.invalid",
            "/\\bad.invalid",
            "https://user:pass@bad.invalid",
            "relative",
        ])
            expect(safeStepUrl(url)).toBeUndefined();
        expect(safeStepUrl("/org/teams")).toBe("/org/teams");
    });
});
