import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
    pendingSurveysQuery,
    submitSurvey,
    SurveyConflictError,
    type SurveyAssignment,
    type SurveyValue,
} from "@/lib/surveys";

function SurveyCard({ assignment, userPk }: { assignment: SurveyAssignment; userPk: number }) {
    const [answers, setAnswers] = useState(new Map<string, SurveyValue>());
    const queryClient = useQueryClient();
    const query = pendingSurveysQuery(userPk);
    const submission = useMutation({
        mutationFn: (payload: { questionKey: string; value: SurveyValue }[]) =>
            submitSurvey(assignment.assignmentId, payload),
        onSuccess: async () => {
            await queryClient.cancelQueries(query);
            queryClient.setQueryData(query.queryKey, (current) => current && ({
                assignments: current.assignments.filter(
                    (item) => item.assignmentId !== assignment.assignmentId,
                ),
            }));
            await queryClient.invalidateQueries(query);
        },
        onError: (error) => {
            if (error instanceof SurveyConflictError) {
                return queryClient.invalidateQueries(query);
            }
        },
    });

    const canSubmit = assignment.questions.every((question) => answers.has(question.key));

    return (
        <Card>
            <CardHeader>
                <CardTitle>{assignment.ratee.name}</CardTitle>
                <CardDescription className="capitalize">
                    {assignment.ratee.role.replaceAll("_", " ")} · {assignment.project.name}
                </CardDescription>
            </CardHeader>
            <CardContent>
                <form
                    className="space-y-5"
                    onSubmit={(event) => {
                        event.preventDefault();
                        if (!canSubmit || submission.isPending) return;
                        submission.mutate(assignment.questions.map(({ key }) => ({
                            questionKey: key,
                            value: answers.get(key) ?? null,
                        })));
                    }}
                >
                    {assignment.questions.map((question) => (
                        <fieldset key={question.key} disabled={submission.isPending}>
                            <legend className="mb-2 text-sm font-medium">{question.text}</legend>
                            <div className="grid gap-1">
                                {question.options.map(({ value, label }) => (
                                    <label key={String(value)} className="flex min-h-8 items-center gap-2 text-sm">
                                        <input
                                            type="radio"
                                            name={`${assignment.assignmentId}-${question.key}`}
                                            checked={answers.get(question.key) === value}
                                            onChange={() => setAnswers((previous) =>
                                                new Map(previous).set(question.key, value),
                                            )}
                                            className="size-4 accent-primary"
                                        />
                                        {label}
                                    </label>
                                ))}
                            </div>
                        </fieldset>
                    ))}
                    {submission.isError && (
                        <p role="alert" className="text-sm text-destructive">{submission.error.message}</p>
                    )}
                    <Button type="submit" disabled={!canSubmit || submission.isPending}>
                        {submission.isPending ? "Submitting…" : "Submit survey"}
                    </Button>
                </form>
            </CardContent>
        </Card>
    );
}

export function Surveys({ userPk }: { userPk: number }) {
    const surveys = useQuery(pendingSurveysQuery(userPk));

    return (
        <section className="w-full max-w-3xl space-y-5">
            <div>
                <h1 className="text-2xl font-semibold">Surveys</h1>
                <p className="text-sm text-muted-foreground">
                    Your answers are anonymous to the person you are rating.
                </p>
            </div>
            {surveys.isPending && <p role="status">Loading surveys…</p>}
            {surveys.isError && (
                <div role="alert" className="flex flex-wrap items-center gap-3">
                    <p>{surveys.error.message}</p>
                    <Button variant="outline" onClick={() => void surveys.refetch()}>
                        Try again
                    </Button>
                </div>
            )}
            {surveys.isSuccess && surveys.data.assignments.length === 0 && (
                <p className="text-sm text-muted-foreground">No pending surveys.</p>
            )}
            {surveys.data?.assignments.map((assignment) => (
                <SurveyCard key={assignment.assignmentId} assignment={assignment} userPk={userPk} />
            ))}
        </section>
    );
}
