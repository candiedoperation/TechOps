import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemberAwardsDialog } from "./MemberAwardsDialog";

const BASE = "/api/portfolio/teams/team-1/members/42/awards";

let awards: {
    id: string;
    title: string;
    reason?: string;
    awardedOn: string;
    revocable: boolean;
}[];

beforeEach(() => {
    awards = [
        {
            id: "a1",
            title: "Best Demo",
            awardedOn: "2026-04-30",
            revocable: true,
        },
        {
            id: "a2",
            title: "Mentor",
            awardedOn: "2025-12-10",
            revocable: false,
        },
    ];
    vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string, init?: RequestInit) => {
            if (init?.method === "POST") {
                const body = JSON.parse(String(init.body));
                awards = [{ id: "a3", revocable: true, ...body }, ...awards];
            } else if (init?.method === "DELETE") {
                awards = awards.filter((a) => !url.endsWith(`/${a.id}`));
            }
            return { ok: true, status: 200, json: async () => awards };
        }),
    );
});
afterEach(() => vi.unstubAllGlobals());

const renderDialog = async () => {
    render(
        <MemberAwardsDialog
            open
            onOpenChange={() => {}}
            teamPk="team-1"
            member={{ pk: "42", name: "Ada Lovelace" }}
        />,
    );
    await waitFor(() =>
        expect(screen.getByText("Best Demo")).toBeInTheDocument(),
    );
};

describe("MemberAwardsDialog", () => {
    it("lists the member's awards; only this team's can be revoked", async () => {
        await renderDialog();
        expect(fetch).toHaveBeenCalledWith(BASE, { credentials: "include" });
        expect(
            screen.getByRole("button", { name: "Revoke Best Demo" }),
        ).toBeInTheDocument();
        expect(
            screen.queryByRole("button", { name: "Revoke Mentor" }),
        ).not.toBeInTheDocument();
        expect(screen.getByText("Another team")).toBeInTheDocument();
    });

    it("grants an award with title, reason and date", async () => {
        const user = userEvent.setup();
        await renderDialog();

        await user.type(screen.getByLabelText("Title"), "Top Reviewer");
        await user.type(screen.getByLabelText(/Reason/), "Reviewed 40 PRs");
        await user.clear(screen.getByLabelText("Date granted"));
        await user.type(screen.getByLabelText("Date granted"), "2026-11-20");
        await user.click(screen.getByRole("button", { name: "Grant award" }));

        await waitFor(() =>
            expect(screen.getByText("Top Reviewer")).toBeInTheDocument(),
        );
        const post = vi
            .mocked(fetch)
            .mock.calls.find(([, init]) => init?.method === "POST")!;
        expect(post[0]).toBe(BASE);
        expect(JSON.parse(String(post[1]!.body))).toEqual({
            title: "Top Reviewer",
            reason: "Reviewed 40 PRs",
            awardedOn: "2026-11-20",
        });
    });

    it("revokes an award", async () => {
        const user = userEvent.setup();
        await renderDialog();

        await user.click(
            screen.getByRole("button", { name: "Revoke Best Demo" }),
        );

        await waitFor(() =>
            expect(screen.queryByText("Best Demo")).not.toBeInTheDocument(),
        );
        expect(
            vi
                .mocked(fetch)
                .mock.calls.some(
                    ([url, init]) =>
                        url === `${BASE}/a1` && init?.method === "DELETE",
                ),
        ).toBe(true);
    });
});
