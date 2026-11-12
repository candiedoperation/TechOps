import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { TeamOnboardingEditor } from "./TeamOnboardingEditor";
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
const template = {
    teamPk: "team-a",
    teamName: "Team A",
    version: 1,
    draft: {
        title: "Team A welcome",
        steps: [{ id: "first", title: "First task", body: "Ask your lead." }],
    },
    publishedRevision: 0,
};
const response = (data: unknown, ok = true) => ({
    ok,
    status: ok ? 200 : 403,
    json: async () => structuredClone(data),
});
function page() {
    render(
        <MemoryRouter initialEntries={["/org/teams/team-a/onboarding"]}>
            <Routes>
                <Route
                    path="/org/teams/:teamId/onboarding"
                    element={<TeamOnboardingEditor />}
                />
            </Routes>
        </MemoryRouter>,
    );
}
beforeEach(() => {
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => response(template) as Response),
    );
});
afterEach(() => {
    vi.unstubAllGlobals();
});
it("saves the draft then publishes precisely its returned version", async () => {
    const user = userEvent.setup();
    vi.mocked(fetch).mockImplementation(
        async (url, options) =>
            response(
                options?.method === "PUT"
                    ? { ...template, version: 2 }
                    : String(url).endsWith("publish")
                      ? { ...template, version: 3, publishedRevision: 1 }
                      : template,
            ) as Response,
    );
    page();
    const title = await screen.findByLabelText("Guide title");
    await user.type(title, "!");
    await user.click(screen.getByRole("button", { name: "Publish guide" }));
    await waitFor(() =>
        expect(fetch).toHaveBeenCalledWith(
            expect.stringContaining("/publish"),
            expect.objectContaining({ body: JSON.stringify({ version: 2 }) }),
        ),
    );
    expect(await screen.findByText(/Published revision 1/)).toBeTruthy();
});
it("preserves unsaved text if saving conflicts", async () => {
    const user = userEvent.setup();
    vi.mocked(fetch).mockImplementation(
        async (_url, options) =>
            response(
                options?.method === "PUT"
                    ? { message: "The guide changed" }
                    : template,
                options?.method !== "PUT",
            ) as Response,
    );
    page();
    const title = await screen.findByLabelText("Guide title");
    await user.type(title, " changed");
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() =>
        expect(
            screen
                .getByRole("button", { name: "Save draft" })
                .hasAttribute("disabled"),
        ).toBe(false),
    );
    expect(title).toHaveValue("Team A welcome changed");
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
});
it("does not show an editor to an unauthorized viewer", async () => {
    vi.mocked(fetch).mockResolvedValue(
        response({ message: "Only team owners may edit" }, false) as Response,
    );
    page();
    expect(await screen.findByRole("alert")).toHaveTextContent(
        "Only team owners may edit",
    );
    expect(screen.queryByLabelText("Guide title")).toBeNull();
});
