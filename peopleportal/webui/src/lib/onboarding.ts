import { PEOPLEPORTAL_SERVER_ENDPOINT } from "@/commons/config";
export interface GuideStep {
    id: string;
    title: string;
    body: string;
    url?: string;
}
export interface Guide {
    title: string;
    steps: GuideStep[];
}
export interface Assignment extends Guide {
    scope: string;
    revision: number;
    completedStepIds: string[];
}
export interface OnboardingState {
    guides: Assignment[];
    pending: boolean;
    teams: {
        pk: string;
        name: string;
        parentPk: string | null;
        hasGuide: boolean;
    }[];
}
export interface TemplateView {
    teamPk: string;
    teamName: string;
    version: number;
    draft: Guide;
    publishedRevision: number;
}

export async function onboardingRequest<T>(
    path: string,
    body?: unknown,
    method = "POST",
): Promise<T> {
    const response = await fetch(
        `${PEOPLEPORTAL_SERVER_ENDPOINT}/api/onboarding/${path}`,
        {
            credentials: "include",
            ...(body === undefined
                ? {}
                : {
                      method,
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify(body),
                  }),
        },
    );
    if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(
            data.message || `Could not load onboarding (${response.status}).`,
        );
    }
    return response.status === 204
        ? (undefined as T)
        : response.json().catch(() => undefined as T);
}

export function safeStepUrl(value?: string): string | undefined {
    if (
        !value ||
        value.includes("\\") ||
        !/^(https?:\/\/|\/(?!\/))/.test(value)
    )
        return;
    try {
        if (value.startsWith("/") && !/^\/(?!\/)/.test(value)) return;
        const url = new URL(value, "https://portal.invalid");
        if (
            ["https:", "http:"].includes(url.protocol) &&
            !url.username &&
            !url.password
        )
            return value;
    } catch {
        /* Render the instructions without an unsafe link. */
    }
}
