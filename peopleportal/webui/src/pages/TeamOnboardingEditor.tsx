import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from "@/components/ui/card";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
    onboardingRequest,
    safeStepUrl,
    type GuideStep,
    type TemplateView,
} from "@/lib/onboarding";

export function TeamOnboardingEditor() {
    const { teamId } = useParams();
    const [template, setTemplate] = useState<TemplateView>();
    const [error, setError] = useState("");
    const [dirty, setDirty] = useState(false);
    const [busy, setBusy] = useState(false);
    const [preview, setPreview] = useState(false);
    const endpoint = `teams/${teamId}`;
    useEffect(() => {
        let cancelled = false;
        setTemplate(undefined);
        setError("");
        setDirty(false);
        onboardingRequest<TemplateView>(`${endpoint}/template`)
            .then((value) => {
                if (!cancelled) setTemplate(value);
            })
            .catch((e: Error) => {
                if (!cancelled) setError(e.message);
            });
        return () => {
            cancelled = true;
        };
    }, [endpoint]);
    useEffect(() => {
        const handler = (event: BeforeUnloadEvent) => {
            if (dirty) {
                event.preventDefault();
                event.returnValue = "";
            }
        };
        window.addEventListener("beforeunload", handler);
        return () => window.removeEventListener("beforeunload", handler);
    }, [dirty]);
    function changeSteps(steps: GuideStep[]) {
        setTemplate((t) => t && { ...t, draft: { ...t.draft, steps } });
        setDirty(true);
    }
    function updateStep(index: number, patch: Partial<GuideStep>) {
        if (template)
            changeSteps(
                template.draft.steps.map((s, i) =>
                    i === index ? { ...s, ...patch } : s,
                ),
            );
    }
    function move(index: number, offset: number) {
        if (!template) return;
        const steps = [...template.draft.steps];
        [steps[index], steps[index + offset]] = [
            steps[index + offset],
            steps[index],
        ];
        changeSteps(steps);
    }
    async function save(publish: boolean) {
        if (!template) return;
        setBusy(true);
        try {
            let saved = template;
            if (dirty || template.version === 0)
                saved = await onboardingRequest<TemplateView>(
                    `${endpoint}/template`,
                    { version: template.version, guide: template.draft },
                    "PUT",
                );
            // Keep the saved version even if publication subsequently fails.
            setTemplate(saved);
            setDirty(false);
            if (publish)
                setTemplate(
                    await onboardingRequest<TemplateView>(
                        `${endpoint}/publish`,
                        { version: saved.version },
                    ),
                );
            toast.success(publish ? "Guide published" : "Draft saved");
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setBusy(false);
        }
    }
    return (
        <div className="mx-auto w-full max-w-4xl space-y-6 py-6">
            <div>
                <Link className="text-sm underline" to={`/org/teams/${teamId}`}>
                    Back to team
                </Link>
                <h1 className="mt-2 text-3xl font-bold">Team onboarding</h1>
                <p className="mt-2 text-muted-foreground">
                    Explain what new members should do first. Include your
                    contacts, meetings, setup, development process and a first
                    task.
                </p>
            </div>
            {error ? (
                <p role="alert">{error}</p>
            ) : !template ? (
                <p role="status">Loading team guide…</p>
            ) : (
                <>
                    <Card>
                        <CardHeader>
                            <CardTitle>{template.teamName}</CardTitle>
                            <CardDescription>
                                {template.publishedRevision
                                    ? `Published revision ${template.publishedRevision}.`
                                    : "No guide published yet."}{" "}
                                Drafts are private to editors. Members receive
                                the latest published guide when onboarding is
                                assigned. Existing checklists keep their
                                assigned revision.
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-4">
                            <Label htmlFor="guide-title">Guide title</Label>
                            <Input
                                id="guide-title"
                                maxLength={120}
                                value={template.draft.title}
                                disabled={busy}
                                onChange={(e) => {
                                    setTemplate({
                                        ...template,
                                        draft: {
                                            ...template.draft,
                                            title: e.target.value,
                                        },
                                    });
                                    setDirty(true);
                                }}
                            />
                            <div className="flex flex-wrap gap-2">
                                <Button
                                    disabled={
                                        busy ||
                                        !dirty ||
                                        !template.draft.steps.length
                                    }
                                    variant="outline"
                                    onClick={() => save(false)}
                                >
                                    Save draft
                                </Button>
                                <Button
                                    disabled={
                                        busy || !template.draft.steps.length
                                    }
                                    onClick={() => save(true)}
                                >
                                    {busy ? "Saving…" : "Publish guide"}
                                </Button>
                                <Button
                                    variant="ghost"
                                    onClick={() => setPreview(!preview)}
                                >
                                    {preview ? "Edit steps" : "Preview draft"}
                                </Button>
                            </div>
                            <p
                                className="text-sm text-muted-foreground"
                                role="status"
                            >
                                {dirty ? "Unsaved changes" : "Draft up to date"}
                            </p>
                        </CardContent>
                    </Card>
                    {template.draft.steps.map((step, index) => (
                        <Card key={step.id}>
                            <CardHeader>
                                <CardTitle>
                                    {index + 1}. {step.title || "New step"}
                                </CardTitle>
                            </CardHeader>
                            <CardContent className="space-y-3">
                                {preview ? (
                                    <>
                                        <p className="whitespace-pre-wrap break-words">
                                            {step.body}
                                        </p>
                                        {safeStepUrl(step.url) && (
                                            <a
                                                className="underline"
                                                href={safeStepUrl(step.url)}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                            >
                                                Open resource
                                            </a>
                                        )}
                                    </>
                                ) : (
                                    <fieldset
                                        disabled={busy}
                                        className="space-y-3"
                                    >
                                        <div className="space-y-2">
                                            <Label htmlFor={`${step.id}-title`}>
                                                Step title
                                            </Label>
                                            <Input
                                                id={`${step.id}-title`}
                                                maxLength={160}
                                                value={step.title}
                                                onChange={(e) =>
                                                    updateStep(index, {
                                                        title: e.target.value,
                                                    })
                                                }
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <Label htmlFor={`${step.id}-body`}>
                                                Instructions
                                            </Label>
                                            <Textarea
                                                id={`${step.id}-body`}
                                                rows={6}
                                                maxLength={10000}
                                                value={step.body}
                                                placeholder="What should this member know or do? Who can help?"
                                                onChange={(e) =>
                                                    updateStep(index, {
                                                        body: e.target.value,
                                                    })
                                                }
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <Label htmlFor={`${step.id}-url`}>
                                                Resource link (optional)
                                            </Label>
                                            <Input
                                                id={`${step.id}-url`}
                                                maxLength={2000}
                                                value={step.url || ""}
                                                placeholder="https://… or /org/…"
                                                onChange={(e) =>
                                                    updateStep(index, {
                                                        url: e.target.value,
                                                    })
                                                }
                                            />
                                        </div>
                                        <div className="flex flex-wrap gap-2">
                                            <Button
                                                aria-label={`Move step ${index + 1} up`}
                                                variant="outline"
                                                disabled={index === 0}
                                                onClick={() => move(index, -1)}
                                            >
                                                <ArrowUp />
                                            </Button>
                                            <Button
                                                aria-label={`Move step ${index + 1} down`}
                                                variant="outline"
                                                disabled={
                                                    index ===
                                                    template.draft.steps
                                                        .length -
                                                        1
                                                }
                                                onClick={() => move(index, 1)}
                                            >
                                                <ArrowDown />
                                            </Button>
                                            <Button
                                                variant="outline"
                                                onClick={() =>
                                                    changeSteps(
                                                        template.draft.steps.filter(
                                                            (s) =>
                                                                s.id !==
                                                                step.id,
                                                        ),
                                                    )
                                                }
                                            >
                                                <Trash2 />
                                                Remove step
                                            </Button>
                                        </div>
                                    </fieldset>
                                )}
                            </CardContent>
                        </Card>
                    ))}
                    {!preview && (
                        <Button
                            disabled={busy || template.draft.steps.length >= 30}
                            variant="outline"
                            onClick={() =>
                                changeSteps([
                                    ...template.draft.steps,
                                    {
                                        id: crypto.randomUUID(),
                                        title: "",
                                        body: "",
                                    },
                                ])
                            }
                        >
                            <Plus />
                            Add step
                        </Button>
                    )}
                </>
            )}
        </div>
    );
}
