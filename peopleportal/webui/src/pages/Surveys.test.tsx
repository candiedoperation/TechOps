import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { pendingSurveysQuery, type SurveyAssignment } from "@/lib/surveys";
import { Surveys } from "./Surveys";

const assignments: SurveyAssignment[] = [{
    assignmentId: "assignment-1",
    roundId: "round-1",
    ratee: { name: "Alex Rivera", role: "tech_lead" },
    project: { name: "Horizon" },
    questions: ["Design", "Guidance"].map((text) => ({
        key: text.toLowerCase(),
        text,
        options: [
            { value: 1, label: "Below expectations" },
            { value: 2, label: "Met expectations" },
            { value: 3, label: "Exceeded expectations" },
            { value: null, label: "Not enough interaction to say" },
        ],
    })),
}];

async function setup() {
    let pending = assignments;
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
            pending = [];
            return new Response(null, { status: 204 });
        }
        return Response.json({ assignments: pending });
    });
    vi.stubGlobal("fetch", fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <Surveys userPk={7} />
        </QueryClientProvider>,
    );
    return {
        fetchMock,
        client,
        user: userEvent.setup(),
        submit: await screen.findByRole("button", { name: "Submit survey" }),
    };
}

afterEach(() => vi.unstubAllGlobals());

test("requires a selection for every question before enabling submission", async () => {
    const { user, submit } = await setup();
    expect(submit).toBeDisabled();
    await user.click(within(screen.getByRole("group", { name: "Design" }))
        .getByRole("radio", { name: "Met expectations" }));
    expect(submit).toBeDisabled();
    await user.click(within(screen.getByRole("group", { name: "Guidance" }))
        .getByRole("radio", { name: "Met expectations" }));
    expect(submit).toBeEnabled();
});

test("submits N/A as null and removes the card from the shared pending cache", async () => {
    const { user, submit, fetchMock, client } = await setup();
    for (const question of ["Design", "Guidance"]) {
        await user.click(within(screen.getByRole("group", { name: question }))
            .getByRole("radio", { name: "Not enough interaction to say" }));
    }
    expect(submit).toBeEnabled();
    await user.click(submit);
    expect(await screen.findByText("No pending surveys.")).toBeInTheDocument();
    expect(screen.queryByText("Alex Rivera")).not.toBeInTheDocument();
    expect(client.getQueryData(pendingSurveysQuery(7).queryKey)).toEqual({ assignments: [] });
    expect(fetchMock).toHaveBeenCalledWith(
        "/api/surveys/assignments/assignment-1",
        expect.objectContaining({
            method: "POST",
            body: JSON.stringify({
                answers: [
                    { questionKey: "design", value: null },
                    { questionKey: "guidance", value: null },
                ],
            }),
        }),
    );
});
