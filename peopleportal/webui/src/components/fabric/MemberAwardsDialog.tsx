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

import React from "react";
import { toast } from "sonner";
import { Loader2Icon, Trash2Icon } from "lucide-react";
import { PEOPLEPORTAL_SERVER_ENDPOINT } from "@/commons/config";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDate, type PortfolioAward } from "@/lib/portfolio";

export interface ManagedAward extends PortfolioAward {
    id: string;
    /* Granted through this team, so this team may revoke it */
    revocable: boolean;
}

const todayIso = () => new Date().toISOString().slice(0, 10);

async function failure(res: Response): Promise<Error> {
    try {
        const body = await res.json();
        if (typeof body?.message === "string") return new Error(body.message);
    } catch {
        /* fall through */
    }
    return new Error(`HTTP ${res.status}`);
}

/**
 * Lets a team lead (anyone holding `corp:membermgmt` on the team) grant and
 * revoke awards for one member. Awards show on the member's public
 * portfolio (#150) as verified, unless the member hides them.
 */
export function MemberAwardsDialog({
    open,
    onOpenChange,
    teamPk,
    member,
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    teamPk?: string;
    member?: { pk: string; name: string };
}) {
    const [awards, setAwards] = React.useState<ManagedAward[] | null>(null);
    const [busy, setBusy] = React.useState(false);
    const [form, setForm] = React.useState({
        title: "",
        reason: "",
        awardedOn: todayIso(),
    });

    const base =
        teamPk && member
            ? `${PEOPLEPORTAL_SERVER_ENDPOINT}/api/portfolio/teams/${encodeURIComponent(teamPk)}/members/${encodeURIComponent(member.pk)}/awards`
            : null;

    React.useEffect(() => {
        if (!open || !base) return;
        let cancelled = false;
        setAwards(null);
        setForm({ title: "", reason: "", awardedOn: todayIso() });
        fetch(base, { credentials: "include" })
            .then(async (res) => {
                if (!res.ok) throw await failure(res);
                const list: ManagedAward[] = await res.json();
                if (!cancelled) setAwards(list);
            })
            .catch((e) => {
                if (!cancelled) {
                    setAwards([]);
                    toast.error(`Couldn't load awards: ${e.message}`);
                }
            });
        return () => {
            cancelled = true;
        };
    }, [open, base]);

    const grant = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!base) return;
        setBusy(true);
        try {
            const res = await fetch(base, {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    title: form.title,
                    ...(form.reason.trim() ? { reason: form.reason } : {}),
                    awardedOn: form.awardedOn,
                }),
            });
            if (!res.ok) throw await failure(res);
            setAwards(await res.json());
            setForm({ title: "", reason: "", awardedOn: todayIso() });
            toast.success(`Granted "${form.title.trim()}" to ${member?.name}`);
        } catch (err) {
            toast.error(
                `Couldn't grant the award: ${err instanceof Error ? err.message : ""}`,
            );
        } finally {
            setBusy(false);
        }
    };

    const revoke = async (award: ManagedAward) => {
        if (!base) return;
        setBusy(true);
        try {
            const res = await fetch(`${base}/${encodeURIComponent(award.id)}`, {
                method: "DELETE",
                credentials: "include",
            });
            if (!res.ok) throw await failure(res);
            setAwards(await res.json());
            toast.success(`Revoked "${award.title}"`);
        } catch (err) {
            toast.error(
                `Couldn't revoke the award: ${err instanceof Error ? err.message : ""}`,
            );
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>Awards for {member?.name}</DialogTitle>
                    <DialogDescription>
                        Awards appear on {member?.name}'s public portfolio as
                        verified by the club. They can hide an award but can't
                        add or edit one.
                    </DialogDescription>
                </DialogHeader>

                <div className="flex flex-col gap-2">
                    <h3 className="text-sm font-semibold">Current awards</h3>
                    {awards === null ? (
                        <p className="text-sm text-muted-foreground">
                            Loading…
                        </p>
                    ) : awards.length === 0 ? (
                        <p className="text-sm text-muted-foreground">
                            No awards yet.
                        </p>
                    ) : (
                        <ul className="flex flex-col divide-y rounded-md border">
                            {awards.map((award) => (
                                <li
                                    key={award.id}
                                    className="flex items-center justify-between gap-3 p-3"
                                >
                                    <div className="min-w-0">
                                        <p className="text-sm font-medium break-words">
                                            {award.title}
                                        </p>
                                        <p className="text-xs text-muted-foreground">
                                            {formatDate(award.awardedOn)}
                                            {award.reason
                                                ? ` · ${award.reason}`
                                                : ""}
                                        </p>
                                    </div>
                                    {award.revocable ? (
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            disabled={busy}
                                            onClick={() => revoke(award)}
                                            aria-label={`Revoke ${award.title}`}
                                        >
                                            <Trash2Icon className="size-4" />
                                            Revoke
                                        </Button>
                                    ) : (
                                        <span className="text-xs text-muted-foreground">
                                            Another team
                                        </span>
                                    )}
                                </li>
                            ))}
                        </ul>
                    )}
                </div>

                <form
                    onSubmit={grant}
                    className="flex flex-col gap-3 border-t pt-4"
                >
                    <h3 className="text-sm font-semibold">Grant an award</h3>
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="award-title">Title</Label>
                        <Input
                            id="award-title"
                            required
                            maxLength={80}
                            placeholder="Best Demo"
                            value={form.title}
                            onChange={(e) =>
                                setForm({ ...form, title: e.target.value })
                            }
                        />
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="award-reason">
                            Reason{" "}
                            <span className="font-normal text-muted-foreground">
                                (optional, one line)
                            </span>
                        </Label>
                        <Input
                            id="award-reason"
                            maxLength={200}
                            value={form.reason}
                            onChange={(e) =>
                                setForm({ ...form, reason: e.target.value })
                            }
                        />
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="award-date">Date granted</Label>
                        <Input
                            id="award-date"
                            type="date"
                            required
                            max={todayIso()}
                            value={form.awardedOn}
                            onChange={(e) =>
                                setForm({ ...form, awardedOn: e.target.value })
                            }
                        />
                    </div>
                    <Button
                        type="submit"
                        className="self-end"
                        disabled={busy || !form.title.trim()}
                    >
                        {busy && <Loader2Icon className="animate-spin" />}
                        Grant award
                    </Button>
                </form>
            </DialogContent>
        </Dialog>
    );
}
