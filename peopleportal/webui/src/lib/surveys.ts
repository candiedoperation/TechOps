import { queryOptions } from "@tanstack/react-query";
import { PEOPLEPORTAL_SERVER_ENDPOINT } from "@/commons/config";

export type SurveyValue = 1 | 2 | 3 | null;

export interface SurveyAssignment {
    assignmentId: string;
    roundId: string;
    ratee: { name: string; role: string };
    project: { name: string };
    questions: {
        key: string;
        text: string;
        options: { value: SurveyValue; label: string }[];
    }[];
}

export function pendingSurveysQuery(userPk: number) {
    return queryOptions({
        queryKey: ["pending-surveys", userPk],
        enabled: userPk > 0,
        queryFn: async ({ signal }): Promise<{ assignments: SurveyAssignment[] }> => {
            const response = await fetch(
                `${PEOPLEPORTAL_SERVER_ENDPOINT}/api/surveys/me`,
                { signal },
            );
            if (!response.ok) throw new Error("Could not load your surveys.");
            return response.json();
        },
    });
}

export async function submitSurvey(
    assignmentId: string,
    answers: { questionKey: string; value: SurveyValue }[],
) {
    const response = await fetch(
        `${PEOPLEPORTAL_SERVER_ENDPOINT}/api/surveys/assignments/${encodeURIComponent(assignmentId)}`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ answers }),
        },
    );
    if (response.status === 409) {
        throw new SurveyConflictError("This survey was already submitted or the round has closed.");
    }
    if (!response.ok) throw new Error("Could not submit your survey. Please try again.");
}

export class SurveyConflictError extends Error {}
