import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Check, ChevronRight, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
    onboardingRequest,
    safeStepUrl,
    type Assignment,
    type OnboardingState,
} from "@/lib/onboarding";

export function MemberLanding() {
    const [destination, setDestination] = useState<string>();
    useEffect(() => {
        let cancelled = false;
        onboardingRequest<{ pending: boolean }>("status")
            .then((data) => {
                if (!cancelled)
                    setDestination(data.pending ? "/welcome" : "/org/people");
            })
            .catch(() => {
                if (!cancelled) setDestination("/org/people");
            });
        return () => {
            cancelled = true;
        };
    }, []);
    return destination ? (
        <Navigate to={destination} replace />
    ) : (
        <p role="status">Opening People Portal…</p>
    );
}

function GuideChecklist({
    guide,
    onComplete,
}: {
    guide: Assignment;
    onComplete: (scope: string, id: string) => Promise<void>;
}) {
    const initial = guide.steps.findIndex(
        (s) => !guide.completedStepIds.includes(s.id),
    );
    const [selected, setSelected] = useState(initial < 0 ? 0 : initial);
    const [saving, setSaving] = useState(false);
    const step = guide.steps[selected];
    const count = guide.steps.filter((s) =>
        guide.completedStepIds.includes(s.id),
    ).length;
    if (!step) return null;
    const complete = guide.completedStepIds.includes(step.id);
    const href = safeStepUrl(step.url);
    return (
        <Card>
            <CardHeader>
                <CardDescription>
                    {guide.scope === "club"
                        ? "Club introduction"
                        : "Team guide"}{" "}
                    · {count} of {guide.steps.length} complete
                </CardDescription>
                <CardTitle>{guide.title}</CardTitle>
                <Progress
                    value={(100 * count) / guide.steps.length}
                    aria-label={`${guide.title} progress`}
                />
            </CardHeader>
            <CardContent className="grid gap-6 md:grid-cols-[220px_minmax(0,1fr)]">
                <nav
                    aria-label={`${guide.title} steps`}
                    className="flex flex-col gap-1"
                >
                    {guide.steps.map((item, index) => (
                        <Button
                            key={item.id}
                            variant={selected === index ? "secondary" : "ghost"}
                            className="justify-start h-auto whitespace-normal text-left"
                            aria-current={
                                selected === index ? "step" : undefined
                            }
                            onClick={() => setSelected(index)}
                        >
                            {guide.completedStepIds.includes(item.id) ? (
                                <Check
                                    className="shrink-0"
                                    aria-label="Complete"
                                />
                            ) : (
                                <span className="shrink-0">{index + 1}.</span>
                            )}
                            {item.title}
                        </Button>
                    ))}
                </nav>
                <div className="min-w-0 space-y-4">
                    <h2 className="text-xl font-semibold">{step.title}</h2>
                    <p className="whitespace-pre-wrap break-words leading-relaxed">
                        {step.body}
                    </p>
                    {href && (
                        <Button variant="outline" asChild>
                            <a
                                href={href}
                                target={
                                    href.startsWith("/") ? undefined : "_blank"
                                }
                                rel="noopener noreferrer"
                            >
                                Open resource
                                <ExternalLink />
                            </a>
                        </Button>
                    )}
                    <div className="flex flex-wrap items-center gap-3 pt-3">
                        <Button
                            className="h-auto min-h-9 max-w-full whitespace-normal text-left"
                            disabled={saving || complete}
                            onClick={async () => {
                                setSaving(true);
                                try {
                                    await onComplete(guide.scope, step.id);
                                    if (selected < guide.steps.length - 1)
                                        setSelected(selected + 1);
                                } catch (error) {
                                    toast.error((error as Error).message);
                                } finally {
                                    setSaving(false);
                                }
                            }}
                        >
                            {saving ? (
                                <Loader2 className="animate-spin" />
                            ) : complete ? (
                                <Check />
                            ) : (
                                <ChevronRight />
                            )}
                            <span className="min-w-0 break-words">
                                {complete
                                    ? "Completed"
                                    : "Mark complete and continue"}
                            </span>
                        </Button>
                        <span className="text-sm text-muted-foreground">
                            Your progress is saved to your account.
                        </span>
                    </div>
                </div>
            </CardContent>
        </Card>
    );
}

export function MemberWelcome() {
    const [data, setData] = useState<OnboardingState>();
    const [error, setError] = useState("");
    const [starting, setStarting] = useState(false);
    function load() {
        setError("");
        onboardingRequest<OnboardingState>("me")
            .then(setData)
            .catch((e: Error) => setError(e.message));
    }
    useEffect(load, []);
    async function complete(scope: string, stepId: string) {
        await onboardingRequest("steps/complete", { scope, stepId });
        setData((current) => {
            if (!current) return current;
            const guides = current.guides.map((guide) =>
                guide.scope === scope
                    ? {
                          ...guide,
                          completedStepIds: [
                              ...new Set([...guide.completedStepIds, stepId]),
                          ],
                      }
                    : guide,
            );
            return {
                ...current,
                guides,
                pending: guides.some((g) =>
                    g.steps.some((s) => !g.completedStepIds.includes(s.id)),
                ),
            };
        });
    }
    return (
        <div className="mx-auto w-full max-w-5xl space-y-6 py-6">
            <div>
                <p className="text-sm text-muted-foreground">Your next steps</p>
                <h1 className="text-3xl font-bold">Welcome to App Dev Club</h1>
                <p className="mt-2 text-muted-foreground">
                    Get to know People Portal and your team. You can leave at
                    any time and return here from the sidebar.
                </p>
            </div>
            {error ? (
                <div role="alert" className="space-y-3">
                    <p>{error}</p>
                    <Button onClick={load}>Try again</Button>
                </div>
            ) : !data ? (
                <p role="status">Loading your onboarding…</p>
            ) : (
                <>
                    {!data.guides.some((g) => g.scope === "club") && (
                        <Card>
                            <CardHeader>
                                <CardTitle>Get to know the club</CardTitle>
                                <CardDescription>
                                    Open the club introduction and your teams'
                                    published guides.
                                </CardDescription>
                            </CardHeader>
                            <CardContent>
                                <Button
                                    disabled={starting}
                                    onClick={async () => {
                                        setStarting(true);
                                        try {
                                            setData(
                                                await onboardingRequest<OnboardingState>(
                                                    "start",
                                                    {},
                                                ),
                                            );
                                        } catch (e) {
                                            toast.error((e as Error).message);
                                        } finally {
                                            setStarting(false);
                                        }
                                    }}
                                >
                                    Start club introduction
                                </Button>
                            </CardContent>
                        </Card>
                    )}
                    {data.guides.map((guide) => (
                        <GuideChecklist
                            key={guide.scope}
                            guide={guide}
                            onComplete={complete}
                        />
                    ))}
                    {data.teams.length > 0 && (
                        <Card>
                            <CardHeader>
                                <CardTitle>Your teams</CardTitle>
                                <CardDescription>
                                    Your leads can publish instructions for the
                                    team and its subteams.
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="space-y-3">
                                {data.teams.map((team) => (
                                    <div
                                        key={team.pk}
                                        className="flex flex-wrap justify-between gap-2 border-b pb-3"
                                    >
                                        <Link
                                            className="underline"
                                            to={`/org/teams/${team.parentPk || team.pk}`}
                                        >
                                            {team.name}
                                        </Link>
                                        <span className="text-sm text-muted-foreground">
                                            {team.hasGuide
                                                ? "Guide available above"
                                                : "No guide published yet. Ask your lead for your next steps."}
                                        </span>
                                    </div>
                                ))}
                            </CardContent>
                        </Card>
                    )}
                    {data.guides.length > 0 && !data.pending && (
                        <div role="status" className="rounded-lg border p-5">
                            <h2 className="font-semibold">
                                You're ready for your next step
                            </h2>
                            <p className="mt-1 text-muted-foreground">
                                Reach out to your lead about your first task or
                                meeting. These guides will stay here for
                                reference.
                            </p>
                            <Button className="mt-4" asChild>
                                <Link to="/org/teams">Go to teams</Link>
                            </Button>
                        </div>
                    )}
                </>
            )}
        </div>
    );
}
