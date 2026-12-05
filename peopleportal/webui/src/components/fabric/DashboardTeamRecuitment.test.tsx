import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
    act,
    render,
    renderHook,
    screen,
    waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode, type ComponentProps } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardTeamRecruitment } from "./DashboardTeamRecuitment";
import {
    useRecruitmentQueries,
    type RecruitmentApplication,
    type RecruitmentDetails,
} from "./recruitment-queries";

vi.mock("@/components/ui/shadcn-io/kanban", async (importOriginal) => {
    const actual =
        await importOriginal<
            typeof import("@/components/ui/shadcn-io/kanban")
        >();
    return {
        ...actual,
        KanbanProvider: (
            props: ComponentProps<typeof actual.KanbanProvider>,
        ) => (
            <>
                <actual.KanbanProvider {...props} />
                <button
                    type="button"
                    onClick={() =>
                        props.onDragEnd?.({
                            active: { id: "a" },
                            over: { id: "Interview" },
                        } as never)
                    }
                >
                    Simulate selected group drag
                </button>
            </>
        ),
    };
});

const basePath = "/org/teams/team-a/recruitment";
const apiPath = "/api/ats/applications/team-a";
const makeApplication = (id: string): RecruitmentApplication => ({
    id,
    applicantId: `person-${id}`,
    name: `Applicant ${id.toUpperCase()}`,
    stage: "Applied",
    appliedAt: "2026-09-01",
    stars: 0,
    rolePreferences: [{ role: "Backend", subteamPk: "backend" }],
});

function deferred<T>() {
    let resolve: (value: T) => void = () => {
        throw new Error("Deferred not initialized");
    };
    const promise = new Promise<T>((complete) => {
        resolve = complete;
    });
    return { promise, resolve };
}

let applications: RecruitmentApplication[];
let details: Map<string, RecruitmentDetails>;
let queuedStage: string;
let requests: {
    path: string;
    signal: AbortSignal | null | undefined;
    method?: string;
    body?: BodyInit | null;
}[];
let responses: Map<string, Promise<Response>>;

beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    applications = [makeApplication("a"), makeApplication("b")];
    details = new Map(
        applications.map((application) => [
            application.id,
            {
                ...application,
                email: `${application.id}@example.invalid`,
                profile: { whyAppDev: `Background ${application.id}` },
                responses: {},
                notes: `Notes ${application.id}`,
                emailUpdates: [],
            },
        ]),
    );
    requests = [];
    queuedStage = "Rejected";
    responses = new Map();
    // Fake HTTP is the boundary; the router, query client, dialogs are real.
    vi.stubGlobal(
        "fetch",
        async (input: RequestInfo | URL, init?: RequestInit) => {
            const path = String(input);
            requests.push({
                path,
                signal: init?.signal,
                method: init?.method,
                body: init?.body,
            });
            const response = responses.get(path);
            if (response) return response;
            if (path === "/api/org/teams/team-a") {
                return Response.json({
                    team: {
                        attributes: {
                            friendlyName: "Test Team",
                            seasonType: "Fall",
                            seasonYear: 2026,
                        },
                    },
                    subteams: [],
                });
            }
            if (path === "/api/ats/stages")
                return Response.json(
                    [
                        "Applied",
                        "Interview",
                        "Rejected",
                        "Potential Hire",
                        "Hired",
                    ].map((id) => ({ id, name: id })),
                );
            if (path === `${apiPath}/bulk-updates`) {
                if (init?.method === "POST") {
                    queuedStage = JSON.parse(String(init.body)).stage;
                    return Response.json(
                        {
                            jobId: "job-1",
                            queued: true,
                            queuedRecipients: 1,
                            validationFailedRecipients: 0,
                        },
                        { status: 201 },
                    );
                }
                return Response.json([]);
            }
            if (path === `${apiPath}/bulk-updates/job-1`) {
                return Response.json({
                    jobId: "job-1",
                    targetStage: queuedStage,
                    status: "queued",
                    createdAt: "2026-09-01T12:00:00.000Z",
                    recipients: [
                        {
                            applicationId: "a",
                            applicantName: "Applicant A",
                            targetStage: queuedStage,
                            status:
                                queuedStage === "Potential Hire"
                                    ? "updated"
                                    : "pending",
                            attempts: 0,
                            createdAt: "2026-09-01T12:00:00.000Z",
                        },
                    ],
                });
            }
            if (path === apiPath) return Response.json(applications);
            for (const application of applications) {
                if (path === `${apiPath}/${application.id}/info`)
                    return Response.json(details.get(application.id));
                if (path === `${apiPath}/${application.applicantId}/resume`)
                    return Response.json({
                        resumeUrl: `https://example.invalid/${application.id}.pdf`,
                    });
                if (path === `${apiPath}/${application.applicantId}/otherapps`)
                    return Response.json([]);
            }
            return Response.json({ message: "Unavailable" }, { status: 404 });
        },
    );
});

afterEach(() => {
    vi.unstubAllGlobals();
});

function openBoard(search = "") {
    const router = createMemoryRouter(
        [
            {
                path: "/org/teams/:teamId/recruitment",
                element: <DashboardTeamRecruitment reviewerId={42} />,
            },
        ],
        {
            initialEntries: [basePath + search],
        },
    );
    const view = render(
        <StrictMode>
            <RouterProvider router={router} />
        </StrictMode>,
    );
    return { router, ...view };
}

async function openA() {
    await userEvent.dblClick(
        await screen.findByRole("button", { name: /Applicant A/ }),
    );
    await screen.findByText("Background a");
    await screen.findByRole("link", { name: /Open resume/ });
}

describe("recruitment review", () => {
    it("uses URL selection, browser history and cached data without losing other parameters", async () => {
        const { router } = openBoard("?filter=interview");
        await openA();
        expect(router.state.location.search).toBe(
            "?filter=interview&application=a",
        );
        await userEvent.click(
            screen.getByRole("button", { name: "Next applicant" }),
        );
        await screen.findByText("Background b");
        expect(router.state.location.search).toContain("application=b");
        await act(() => router.navigate(-1));
        expect(screen.getByText("Background a")).toBeInTheDocument();
        expect(screen.getByTitle("Resume")).toHaveAttribute(
            "src",
            "https://example.invalid/a.pdf",
        );
        await act(() => router.navigate(1));
        expect(screen.getByText("Background b")).toBeInTheDocument();
        expect(
            requests.filter((request) => request.path === `${apiPath}/a/info`),
        ).toHaveLength(1);
        expect(
            requests.filter(
                (request) => request.path === `${apiPath}/person-a/resume`,
            ),
        ).toHaveLength(1);
        expect(
            requests.filter(
                (request) => request.path === `${apiPath}/person-a/otherapps`,
            ),
        ).toHaveLength(1);
        await userEvent.click(screen.getByRole("button", { name: "Close" }));
        expect(router.state.location.search).toBe("?filter=interview");
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("ignores late responses from the previous applicant, even if transport ignores cancellation", async () => {
        const slowDetails = deferred<Response>();
        const slowResume = deferred<Response>();
        const slowHistory = deferred<Response>();
        responses.set(`${apiPath}/a/info`, slowDetails.promise);
        responses.set(`${apiPath}/person-a/resume`, slowResume.promise);
        responses.set(`${apiPath}/person-a/otherapps`, slowHistory.promise);
        openBoard();
        await userEvent.dblClick(
            await screen.findByRole("button", { name: /Applicant A/ }),
        );
        expect(
            screen.getByText("Loading other applications…"),
        ).toBeInTheDocument();
        expect(
            screen.queryByText("No other applications found."),
        ).not.toBeInTheDocument();
        await userEvent.click(
            screen.getByRole("button", { name: "Next applicant" }),
        );
        await screen.findByText("Background b");
        await screen.findByRole("link", { name: /Open resume/ });
        expect(
            requests.find((request) => request.path === `${apiPath}/a/info`)
                ?.signal?.aborted,
        ).toBe(true);
        await act(async () => {
            slowDetails.resolve(Response.json(details.get("a")));
            slowResume.resolve(
                Response.json({ resumeUrl: "https://example.invalid/a.pdf" }),
            );
            slowHistory.resolve(
                Response.json([
                    {
                        id: "other",
                        teamName: "A's other team",
                        stage: "Applied",
                        appliedAt: "2026-09-01",
                    },
                ]),
            );
        });
        expect(
            screen.getByRole("heading", { name: "Applicant B" }),
        ).toBeInTheDocument();
        expect(screen.getByText("Background b")).toBeInTheDocument();
        expect(screen.queryByText("Background a")).not.toBeInTheDocument();
        expect(screen.queryByText("A's other team")).not.toBeInTheDocument();
        expect(screen.getByTitle("Resume")).toHaveAttribute(
            "src",
            "https://example.invalid/b.pdf",
        );
    });

    it("keeps a saved rating when the initial applications response arrives after the save", async () => {
        const staleList = deferred<Response>();
        responses.set(apiPath, staleList.promise);
        responses.set(
            `${apiPath}/a/feedback`,
            Promise.resolve(Response.json({})),
        );
        const client = new QueryClient();
        const { result } = renderHook(
            () => useRecruitmentQueries("team-a", "a"),
            {
                wrapper: ({ children }) => (
                    <QueryClientProvider client={client}>
                        {children}
                    </QueryClientProvider>
                ),
            },
        );
        await waitFor(() => expect(result.current.details.data).toBeDefined());
        // Later reads see the saved rating; the initial list read still holds the old one.
        responses.delete(apiPath);
        applications[0].stars = 5;
        details.get("a")!.stars = 5;
        act(() =>
            result.current.feedback.mutate({ applicationId: "a", stars: 5 }),
        );
        await waitFor(() => expect(result.current.details.data?.stars).toBe(5));
        await act(async () =>
            staleList.resolve(Response.json([makeApplication("a")])),
        );
        await waitFor(() =>
            expect(result.current.applications.isFetching).toBe(false),
        );
        expect(result.current.selected?.stars).toBe(5);
    });

    it("queues selected applicants and shows the persisted batch progress", async () => {
        openBoard();
        await userEvent.click(
            await screen.findByRole("button", { name: /Applicant A/ }),
        );
        await userEvent.click(
            screen.getByRole("button", { name: "Update selected (1)" }),
        );
        const stageSelect = screen.getByRole("combobox", {
            name: "New application stage",
        });
        stageSelect.focus();
        await userEvent.keyboard("{ENTER}{ARROWDOWN}{ENTER}");
        await userEvent.click(
            screen.getByRole("button", {
                name: "Queue update for 1 applicants",
            }),
        );

        const progressDialog = await screen.findByRole("dialog", {
            name: "Bulk update progress",
        });
        expect(progressDialog).toHaveTextContent("Pending: 1");
        expect(progressDialog).toHaveTextContent("Applicant A");

        const submittedRequest = requests.find(
            (request) =>
                request.path === `${apiPath}/bulk-updates` &&
                request.method === "POST",
        );
        expect(submittedRequest).toBeDefined();
        expect(JSON.parse(String(submittedRequest?.body))).toEqual({
            applicationIds: ["a"],
            stage: "Rejected",
        });
    });

    it("queues Potential Hire as a stage-only batch", async () => {
        openBoard();
        await userEvent.click(
            await screen.findByRole("button", { name: /Applicant A/ }),
        );
        await userEvent.click(
            screen.getByRole("button", { name: "Update selected (1)" }),
        );
        const stageSelect = screen.getByRole("combobox", {
            name: "New application stage",
        });
        stageSelect.focus();
        await userEvent.keyboard("{ENTER}{ARROWDOWN}{ARROWDOWN}{ENTER}");
        expect(
            screen.getByText(/Applicants will not be emailed/),
        ).toBeInTheDocument();
        await userEvent.click(
            screen.getByRole("button", {
                name: "Queue update for 1 applicants",
            }),
        );

        const progressDialog = await screen.findByRole("dialog", {
            name: "Bulk update progress",
        });
        expect(progressDialog).toHaveTextContent("Moved: 1");
        expect(progressDialog).not.toHaveTextContent("updated (no email)");

        const submittedRequest = requests.find(
            (request) =>
                request.path === `${apiPath}/bulk-updates` &&
                request.method === "POST",
        );
        expect(JSON.parse(String(submittedRequest?.body))).toEqual({
            applicationIds: ["a"],
            stage: "Potential Hire",
        });
    });

    it("uses a selected-card drag to confirm and queue the whole selection", async () => {
        openBoard();
        await userEvent.click(
            await screen.findByRole("button", { name: /Applicant A/ }),
        );
        await userEvent.click(
            screen.getByRole("button", { name: /Applicant B/ }),
        );

        await userEvent.click(
            screen.getByRole("button", {
                name: "Simulate selected group drag",
            }),
        );

        expect(
            await screen.findByText("Interview scheduling link"),
        ).toBeInTheDocument();
        expect(
            screen.getByText(
                /Click cards to select; double-click to open details\..*Drag a selected card to a status to queue the group \(Hired excluded\)\./,
            ),
        ).toBeInTheDocument();

        await userEvent.type(
            screen.getByPlaceholderText("https://..."),
            "https://example.invalid/interview",
        );
        await userEvent.type(
            screen.getByPlaceholderText(
                "50-500 characters",
            ),
            "Please prepare to discuss your recent work and interests.",
        );
        await userEvent.click(
            screen.getByRole("button", {
                name: "Queue update for 2 applicants",
            }),
        );

        const submittedRequest = requests.find(
            (request) =>
                request.path === `${apiPath}/bulk-updates` &&
                request.method === "POST",
        );
        expect(JSON.parse(String(submittedRequest?.body))).toEqual({
            applicationIds: ["a", "b"],
            stage: "Interview",
            interviewLink: "https://example.invalid/interview",
            interviewGuidelines:
                "Please prepare to discuss your recent work and interests.",
        });
    });

    it("shows a sent-email indicator and batch email history without timestamps", async () => {
        applications[0].latestEmailUpdate = {
            stage: "Rejected",
            status: "sent",
            updatedAt: "2026-09-01T12:00:00.000Z",
        };
        details.get("a")!.emailUpdates = [
            {
                jobId: "job-1",
                stage: "Rejected",
                status: "sent",
                attempts: 1,
                createdAt: "2026-09-01T12:00:00.000Z",
                sentAt: "2026-09-01T12:01:00.000Z",
            },
        ];

        openBoard();
        expect(
            await screen.findByRole("img", {
                name: "Email sent for Rejected",
            }),
        ).toBeInTheDocument();
        await openA();

        expect(screen.getByText("Batch email history")).toBeInTheDocument();
        expect(screen.getByText("Attempts: 1")).toBeInTheDocument();
        expect(screen.queryByText(/Sent 2026/)).not.toBeInTheDocument();
        expect(screen.queryByText(/updated \(no email\)/)).not.toBeInTheDocument();
    });

    it("shows a failed-email indicator for a single-card stage update", async () => {
        applications[0].latestEmailUpdate = {
            stage: "Hired",
            status: "failed",
            updatedAt: "2026-09-01T12:00:00.000Z",
        };

        openBoard();

        expect(
            await screen.findByRole("img", {
                name: "Email not sent for Hired",
            }),
        ).toBeInTheDocument();
    });

    it("disables selecting a card while its confirmed stage update is pending", async () => {
        applications[0].stageUpdatePending = true;

        openBoard();

        expect(
            await screen.findByRole("button", { name: /Applicant A/ }),
        ).toHaveAttribute("aria-disabled", "true");
        expect(screen.queryByText("Update pending")).not.toBeInTheDocument();
    });

    it("selects and highlights a card on click without a checkbox", async () => {
        openBoard();
        const applicantCard = await screen.findByRole("button", {
            name: /Applicant A/,
        });

        await userEvent.click(applicantCard);

        expect(applicantCard).toHaveAttribute("aria-pressed", "true");
        expect(applicantCard.querySelector(".ring-primary")).toBeInTheDocument();
        expect(
            screen.queryByRole("checkbox", { name: /Applicant A/ }),
        ).not.toBeInTheDocument();
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("opens applicant details on double-click", async () => {
        const { router } = openBoard();
        await userEvent.dblClick(
            await screen.findByRole("button", { name: /Applicant A/ }),
        );

        expect(await screen.findByText("Background a")).toBeInTheDocument();
        expect(router.state.location.search).toBe("?application=a");
    });

    it.each(["Rejected", "Hired"])(
        "prevents dragging terminal %s applications",
        async (terminalStage) => {
            applications[0].stage = terminalStage;

            openBoard();

            expect(
                await screen.findByRole("button", {
                    name: /Applicant A/,
                }),
            ).toHaveAttribute("aria-disabled", "true");
        },
    );
});
