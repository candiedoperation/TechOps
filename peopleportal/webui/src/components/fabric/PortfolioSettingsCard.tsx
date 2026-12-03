/**
  People Portal UI
  Copyright (C) 2026  Atheesh Thirumalairajan

  This program is free software: you can redistribute it and/or modify
  it under the terms of the GNU General Public License as published by
  the Free Software Foundation, either version 3 of the License, or
  (at your option) any later version.

  This program is distributed in the hope that it will be useful,
  but WITHOUT ANY WARRANTY; without even the implied warranty of
  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
  GNU General Public License for more details.

  You should have received a copy of the GNU General Public License
  along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Copy, ExternalLink } from "lucide-react";
import { PEOPLEPORTAL_SERVER_ENDPOINT } from "@/commons/config";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
    HEADLINE_MAX,
    formatDate,
    portfolioUrl,
    seasonLabel,
    teamLabel,
    type PortfolioSettings,
    type PortfolioSettingsView,
} from "@/lib/portfolio";

/* A pseudo-element widens the switch's hit area to 44px without changing how
   it looks */
const TOUCH_SWITCH =
    "relative after:absolute after:-inset-x-1.5 after:-inset-y-3.5 after:content-['']";

const SETTINGS_URL = `${PEOPLEPORTAL_SERVER_ENDPOINT}/api/portfolio/me/settings`;

async function errorMessage(res: Response): Promise<string> {
    try {
        const body = await res.json();
        if (typeof body?.message === "string") return body.message;
    } catch {
        /* fall through */
    }
    return "Please try again.";
}

/**
 * The member's own controls for their public portfolio (#150): turn the page
 * on or off, copy its link, choose which roles and awards it shows, and
 * write the separate, unverified "From you" section. Switches save at once
 * and roll back if the server refuses; the text fields save with a button.
 */
export function PortfolioSettingsCard({ username }: { username: string }) {
    const [view, setView] = useState<PortfolioSettingsView | null>(null);
    const [loadFailed, setLoadFailed] = useState(false);
    const [saving, setSaving] = useState(false);
    const [draft, setDraft] = useState({
        headline: "",
        githubUrl: "",
        linkedinUrl: "",
    });
    const shareLink = portfolioUrl(username, window.location.origin);

    useEffect(() => {
        let cancelled = false;
        fetch(SETTINGS_URL, { credentials: "include" })
            .then(async (res) => {
                if (!res.ok) throw new Error(res.statusText);
                const data: PortfolioSettingsView = await res.json();
                if (cancelled) return;
                setView(data);
                setDraft({
                    headline: data.settings.headline ?? "",
                    githubUrl: data.settings.githubUrl ?? "",
                    linkedinUrl: data.settings.linkedinUrl ?? "",
                });
            })
            .catch(() => {
                if (!cancelled) setLoadFailed(true);
            });
        return () => {
            cancelled = true;
        };
    }, []);

    const save = async (
        update: Partial<PortfolioSettings>,
    ): Promise<boolean> => {
        if (!view) return false;
        const previous = view.settings;
        setView({ ...view, settings: { ...previous, ...update } });
        setSaving(true);
        try {
            const res = await fetch(SETTINGS_URL, {
                method: "PATCH",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(update),
            });
            if (!res.ok) throw new Error(await errorMessage(res));
            const settings: PortfolioSettings = await res.json();
            setView((v) => (v ? { ...v, settings } : v));
            return true;
        } catch (e) {
            setView((v) => (v ? { ...v, settings: previous } : v));
            toast.error(
                `Couldn't update your portfolio. ${e instanceof Error ? e.message : ""}`,
            );
            return false;
        } finally {
            setSaving(false);
        }
    };

    const toggle = (
        key: "hiddenRoleIds" | "hiddenAwardIds",
        id: string,
        shown: boolean,
    ) => {
        if (!view) return;
        const hidden = new Set(view.settings[key]);
        if (shown) hidden.delete(id);
        else hidden.add(id);
        save({ [key]: [...hidden] });
    };

    const saveAbout = async () => {
        const saved = await save({
            headline: draft.headline,
            githubUrl: draft.githubUrl,
            linkedinUrl: draft.linkedinUrl,
        });
        if (saved) toast.success("Saved");
    };

    const copyLink = async () => {
        try {
            await navigator.clipboard.writeText(shareLink);
            toast.info("Portfolio link copied to clipboard");
        } catch {
            toast.error("Failed to copy link");
        }
    };

    return (
        <section
            aria-labelledby="portfolio-settings-heading"
            className="flex flex-col gap-6 rounded-2xl border bg-card p-7 dark:border-zinc-800 dark:bg-[#111113]"
        >
            <div className="flex items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                    <h2
                        id="portfolio-settings-heading"
                        className="text-lg font-semibold"
                    >
                        Public portfolio
                    </h2>
                    <p className="text-sm text-balance text-muted-foreground">
                        Share your verified club roles and projects with one
                        link. It stays off until you turn it on.
                    </p>
                </div>
                <Switch
                    id="portfolio-public"
                    aria-labelledby="portfolio-settings-heading"
                    className={cn("mt-1", TOUCH_SWITCH)}
                    checked={view?.settings.isPublic ?? false}
                    disabled={!view || saving}
                    onCheckedChange={(checked) => save({ isPublic: checked })}
                />
            </div>

            {!view && !loadFailed && (
                <div className="flex flex-col gap-3" aria-busy="true">
                    <Skeleton className="h-11 w-full" />
                    <Skeleton className="h-24 w-full" />
                </div>
            )}
            {loadFailed && (
                <p className="text-sm text-destructive">
                    Couldn't load your portfolio settings. Refresh to try again.
                </p>
            )}

            {view && (
                <PortfolioSettingsBody
                    view={view}
                    saving={saving}
                    shareLink={shareLink}
                    username={username}
                    draft={draft}
                    onDraftChange={setDraft}
                    onToggle={toggle}
                    onCopy={copyLink}
                    onSaveAbout={saveAbout}
                />
            )}
        </section>
    );
}

function PortfolioSettingsBody({
    view,
    saving,
    shareLink,
    username,
    draft,
    onDraftChange,
    onToggle,
    onCopy,
    onSaveAbout,
}: {
    view: PortfolioSettingsView;
    saving: boolean;
    shareLink: string;
    username: string;
    draft: { headline: string; githubUrl: string; linkedinUrl: string };
    onDraftChange: (draft: {
        headline: string;
        githubUrl: string;
        linkedinUrl: string;
    }) => void;
    onToggle: (
        key: "hiddenRoleIds" | "hiddenAwardIds",
        id: string,
        shown: boolean,
    ) => void;
    onCopy: () => void;
    onSaveAbout: () => void;
}) {
    const { settings } = view;
    const off = !settings.isPublic;
    const aboutChanged =
        draft.headline !== (settings.headline ?? "") ||
        draft.githubUrl !== (settings.githubUrl ?? "") ||
        draft.linkedinUrl !== (settings.linkedinUrl ?? "");

    return (
        <>
            <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                    aria-label="Portfolio link"
                    readOnly
                    value={shareLink}
                    className="h-11 font-mono text-sm"
                    onFocus={(e) => e.currentTarget.select()}
                />
                <div className="flex gap-2">
                    <Button
                        variant="outline"
                        className="h-11 flex-1"
                        onClick={onCopy}
                        disabled={off}
                    >
                        <Copy className="size-4" />
                        Copy link
                    </Button>
                    {off ? (
                        <Button
                            variant="outline"
                            className="h-11 flex-1"
                            disabled
                        >
                            <ExternalLink className="size-4" />
                            Open
                        </Button>
                    ) : (
                        <Button
                            variant="outline"
                            className="h-11 flex-1"
                            asChild
                        >
                            <a
                                href={`/u/${encodeURIComponent(username)}`}
                                target="_blank"
                                rel="noreferrer"
                            >
                                <ExternalLink className="size-4" />
                                Open
                            </a>
                        </Button>
                    )}
                </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
                <p className="rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-900 dark:border-green-800 dark:bg-green-950 dark:text-green-300">
                    <span className="font-medium">
                        Anyone with the link sees:
                    </span>{" "}
                    your name and photo, plus the roles, awards and projects you
                    leave on below.
                </p>
                <p className="rounded-xl border p-4 text-sm text-muted-foreground dark:border-zinc-800">
                    <span className="font-medium text-foreground">
                        Never shown:
                    </span>{" "}
                    email, phone, major, graduation date and your LinkedIn on
                    file.
                </p>
            </div>

            <ToggleList
                title="Roles shown on your page"
                empty="No roles yet."
                off={off}
                saving={saving}
                items={view.roles.map((role) => ({
                    id: role.id,
                    primary: `${role.roleTitle} · ${teamLabel(role)}`,
                    secondary: role.current
                        ? "Ongoing"
                        : seasonLabel(role.seasonType, role.seasonYear),
                    shown: !settings.hiddenRoleIds.includes(role.id),
                }))}
                onToggle={(id, shown) => onToggle("hiddenRoleIds", id, shown)}
            />

            <ToggleList
                title="Awards shown on your page"
                empty="No awards yet. Team leads grant them."
                off={off}
                saving={saving}
                items={view.awards.map((award) => ({
                    id: award.id,
                    primary: award.title,
                    secondary: formatDate(award.awardedOn),
                    shown: !settings.hiddenAwardIds.includes(award.id),
                }))}
                onToggle={(id, shown) => onToggle("hiddenAwardIds", id, shown)}
            />

            <div className="flex flex-col gap-4 border-t pt-6 dark:border-zinc-800">
                <div>
                    <h3 className="text-sm font-semibold">From you</h3>
                    <p className="text-sm text-muted-foreground">
                        Shown in a separate section labelled as not verified by
                        the club. Your LinkedIn on file is never used.
                    </p>
                </div>
                <Field
                    id="portfolio-headline"
                    label="Headline"
                    hint={`${draft.headline.length}/${HEADLINE_MAX}`}
                >
                    <Input
                        id="portfolio-headline"
                        className="h-11"
                        maxLength={HEADLINE_MAX}
                        placeholder="What you build or want to work on"
                        value={draft.headline}
                        onChange={(e) =>
                            onDraftChange({
                                ...draft,
                                headline: e.target.value,
                            })
                        }
                    />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field id="portfolio-github" label="GitHub URL">
                        <Input
                            id="portfolio-github"
                            className="h-11 font-mono text-sm"
                            inputMode="url"
                            placeholder="https://github.com/username"
                            value={draft.githubUrl}
                            onChange={(e) =>
                                onDraftChange({
                                    ...draft,
                                    githubUrl: e.target.value,
                                })
                            }
                        />
                    </Field>
                    <Field id="portfolio-linkedin" label="LinkedIn URL">
                        <Input
                            id="portfolio-linkedin"
                            className="h-11 font-mono text-sm"
                            inputMode="url"
                            placeholder="https://www.linkedin.com/in/username"
                            value={draft.linkedinUrl}
                            onChange={(e) =>
                                onDraftChange({
                                    ...draft,
                                    linkedinUrl: e.target.value,
                                })
                            }
                        />
                    </Field>
                </div>
                <Button
                    className="h-11 self-start"
                    onClick={onSaveAbout}
                    disabled={saving || !aboutChanged}
                >
                    Save
                </Button>
            </div>

            <p className="border-t pt-5 text-xs text-muted-foreground dark:border-zinc-800">
                Roles and awards come from App Dev Club records. You can hide
                them, but you can't add or edit them. That is what the Verified
                badge means.
            </p>
        </>
    );
}

function Field({
    id,
    label,
    hint,
    children,
}: {
    id: string;
    label: string;
    hint?: string;
    children: ReactNode;
}) {
    return (
        <div className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between">
                <Label htmlFor={id}>{label}</Label>
                {hint && (
                    <span className="text-xs text-muted-foreground">
                        {hint}
                    </span>
                )}
            </div>
            {children}
        </div>
    );
}

function ToggleList({
    title,
    empty,
    items,
    off,
    saving,
    onToggle,
}: {
    title: string;
    empty: string;
    items: { id: string; primary: string; secondary: string; shown: boolean }[];
    off: boolean;
    saving: boolean;
    onToggle: (id: string, shown: boolean) => void;
}) {
    return (
        /* Kept in place while off so the card doesn't jump, but greyed out:
           nothing is shown publicly until the page is on. */
        <div
            className={cn(
                "flex flex-col gap-1 transition-opacity",
                off && "opacity-50",
            )}
            aria-disabled={off}
        >
            <h3 className="text-sm font-semibold">{title}</h3>
            {items.length === 0 ? (
                <p className="text-sm text-muted-foreground">{empty}</p>
            ) : (
                <ul className="flex flex-col">
                    {items.map((item) => {
                        const switchId = `portfolio-item-${item.id}`;
                        return (
                            <li
                                key={item.id}
                                className="flex min-h-11 items-center justify-between gap-3 py-1.5"
                            >
                                <Label
                                    htmlFor={switchId}
                                    className="flex flex-col items-start gap-0 font-normal"
                                >
                                    <span
                                        className={cn(
                                            "text-sm",
                                            !item.shown &&
                                                "text-muted-foreground line-through",
                                        )}
                                    >
                                        {item.primary}
                                    </span>
                                    <span className="text-xs text-muted-foreground">
                                        {item.secondary}
                                        {!item.shown &&
                                            " · hidden from your page"}
                                    </span>
                                </Label>
                                <Switch
                                    id={switchId}
                                    className={TOUCH_SWITCH}
                                    checked={item.shown}
                                    disabled={off || saving}
                                    onCheckedChange={(checked) =>
                                        onToggle(item.id, checked)
                                    }
                                />
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
}
