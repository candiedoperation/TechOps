"""Pure ownership and capacity metric calculations for T5.7.

Every function here takes plain Python objects and returns plain Python
objects. Nothing opens a database connection or calls Dagster, so the formulas
in the T5.7 spec can be unit tested on their own.

Notation from the spec:
    R(P)  the project's repositories, each at its latest complete pipeline run
          with completed_at <= as_of.
    L(p)  eligible surviving lines of resolved person p across R(P), from
          blame_commit_summary. Includes people not on the roster.
    U     eligible surviving lines with no resolved Authentik pk.
    T     all eligible surviving lines = sum of L(p) + U.
    T_res resolved eligible surviving lines = sum of L(p).
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

from .metrics_flow import FlowMetric, monday_of

# The metric_key values T5.7 owns in horizon_projects.project_metrics.
OWNERSHIP_METRIC_KEYS = (
    "bus_factor_50",
    "top_owner_share",
    "ownership_hhi",
    "active_contributors",
    "team_size_engineering",
    "unresolved_identity_share",
    "former_member_line_share",
    "active_engineers",
)

# A member counts as active with commit activity in this many days before as_of.
ACTIVE_WINDOW_DAYS = 14

# Roles (project_members.roles) that count as engineering capacity.
ENGINEERING_ROLES = frozenset({"engineer", "tech_lead"})

RepositoryKey = tuple[str, str]  # (organization, repository)


@dataclass(frozen=True)
class PipelineRun:
    """One horizon_gt_features.pipeline_runs row (one repository capture)."""

    run_id: str
    organization: str
    repository: str
    status: str
    completed_at: datetime | None


@dataclass(frozen=True)
class BlameSummaryRow:
    """One horizon_gt_features.blame_commit_summary row (T2.5), trimmed to what T5.7 reads."""

    run_id: str
    organization: str
    repository: str
    authentik_user_pk: str | None
    eligible: bool
    line_count: int


@dataclass(frozen=True)
class CommitActivity:
    """One horizon_gt_features.member_commit_activity row (T2.6)."""

    organization: str
    repository: str
    authentik_user_pk: str
    activity_at: datetime
    source: str  # 'default_branch' or 'pr_branch'
    eligible_lines_changed: int | None  # NULL for pr_branch rows


@dataclass(frozen=True)
class ProjectMember:
    """One horizon_gt_features.project_members row (T1.1), trimmed to what T5.7 reads."""

    authentik_user_pk: str
    roles: tuple[str, ...]

    @property
    def is_engineering(self) -> bool:
        return any(role in ENGINEERING_ROLES for role in self.roles)


@dataclass(frozen=True)
class LineTotals:
    """L(p) for every resolved person plus U, for one project."""

    lines_by_person: dict[str, int]
    unresolved_lines: int

    @property
    def total(self) -> int:  # T
        return self.resolved_total + self.unresolved_lines

    @property
    def resolved_total(self) -> int:  # T_res
        return sum(self.lines_by_person.values())


def latest_complete_runs(
    runs: list[PipelineRun], repositories: list[RepositoryKey], as_of: datetime
) -> dict[RepositoryKey, PipelineRun]:
    """R(P): each repository's latest complete run with completed_at <= as_of.

    Repositories with no such run are left out.
    """
    wanted = set(repositories)
    latest: dict[RepositoryKey, PipelineRun] = {}
    for run in runs:
        key = (run.organization, run.repository)
        if key not in wanted or run.status != "complete" or run.completed_at is None:
            continue
        if run.completed_at > as_of:
            continue
        current = latest.get(key)
        if current is None or run.completed_at > current.completed_at:
            latest[key] = run
    return latest


def line_totals(rows: list[BlameSummaryRow], run_ids: set[str]) -> LineTotals:
    """Add up eligible lines per resolved person, and unresolved lines, over the given runs."""
    lines_by_person: dict[str, int] = {}
    unresolved = 0
    for row in rows:
        if row.run_id not in run_ids or not row.eligible:
            continue
        if row.authentik_user_pk is None:
            unresolved += row.line_count
        else:
            pk = row.authentik_user_pk
            lines_by_person[pk] = lines_by_person.get(pk, 0) + row.line_count
    return LineTotals(lines_by_person, unresolved)


# Each metric returns (value, missing_reason). Exactly one of the two is None.
MetricResult = tuple[float | None, str | None]


def bus_factor_50(totals: LineTotals) -> MetricResult:
    """Smallest k such that the top k people's lines exceed half of T.

    People are sorted by lines, largest first; ties do not change k because only
    the running total matters. Unresolved lines count toward T but belong to no
    person, so when even all resolved people stay at or under half of T, the
    value is NULL with reason too_many_unresolved.
    """
    if totals.total == 0:
        return None, "no_eligible_lines"
    half = 0.5 * totals.total
    running = 0
    for k, lines in enumerate(sorted(totals.lines_by_person.values(), reverse=True), start=1):
        running += lines
        if running > half:
            return float(k), None
    return None, "too_many_unresolved"


def top_owner_share(totals: LineTotals) -> MetricResult:
    """The largest single person's share of all eligible lines (max L(p) / T)."""
    if totals.total == 0:
        return None, "no_eligible_lines"
    if not totals.lines_by_person:
        return None, "no_resolved_authors"
    return max(totals.lines_by_person.values()) / totals.total, None


def ownership_hhi(totals: LineTotals) -> MetricResult:
    """Herfindahl index over resolved people: sum of (L(p) / T_res)^2, from 1/N to 1."""
    if totals.resolved_total == 0:
        reason = "no_eligible_lines" if totals.total == 0 else "no_resolved_authors"
        return None, reason
    return sum((lines / totals.resolved_total) ** 2 for lines in totals.lines_by_person.values()), None


def unresolved_identity_share(totals: LineTotals) -> MetricResult:
    """Share of eligible lines whose author has no Authentik pk (U / T)."""
    if totals.total == 0:
        return None, "no_eligible_lines"
    return totals.unresolved_lines / totals.total, None


def former_member_line_share(totals: LineTotals, roster: set[str]) -> MetricResult:
    """Share of eligible lines by resolved people who are no longer on the roster.

    Unresolved lines are not counted here (they are in unresolved_identity_share),
    but they stay in the denominator T.
    """
    if totals.total == 0:
        return None, "no_eligible_lines"
    former = sum(lines for pk, lines in totals.lines_by_person.items() if pk not in roster)
    return former / totals.total, None


def active_member_pks(
    activity: list[CommitActivity],
    members: list[ProjectMember],
    repositories: set[RepositoryKey],
    as_of: datetime,
) -> set[str]:
    """Roster members with qualifying commit activity in the 14 days before as_of.

    A row qualifies when it is in one of R(P)'s repositories, as_of - 14 days <
    activity_at <= as_of, and it is a PR-branch commit or a default-branch commit
    that changed at least one eligible line.
    """
    roster = {member.authentik_user_pk for member in members}
    window_start = as_of - timedelta(days=ACTIVE_WINDOW_DAYS)
    active: set[str] = set()
    for row in activity:
        if row.authentik_user_pk not in roster:
            continue
        if (row.organization, row.repository) not in repositories:
            continue
        if not (window_start < row.activity_at <= as_of):
            continue
        if row.source == "pr_branch" or (row.eligible_lines_changed or 0) > 0:
            active.add(row.authentik_user_pk)
    return active


def project_ownership_metrics(
    *,
    repositories: list[RepositoryKey],
    runs: list[PipelineRun],
    blame_rows: list[BlameSummaryRow],
    activity: list[CommitActivity],
    members: list[ProjectMember],
    as_of: datetime,
) -> list[FlowMetric]:
    """All eight T5.7 metrics for one project, dated to the run's week."""
    week_start = monday_of(as_of)
    source_runs = latest_complete_runs(runs, repositories, as_of)
    run_ids = {run.run_id for run in source_runs.values()}
    totals = line_totals(blame_rows, run_ids)
    roster = {member.authentik_user_pk for member in members}
    engineering = {member.authentik_user_pk for member in members if member.is_engineering}
    active = active_member_pks(activity, members, set(source_runs), as_of)

    line_evidence = {
        "eligible_lines": totals.total,
        "resolved_lines": totals.resolved_total,
        "unresolved_lines": totals.unresolved_lines,
        "resolved_people": len(totals.lines_by_person),
        "source_run_ids": sorted(run_ids),
        "repositories_without_complete_run": sorted(
            f"{org}/{repo}" for org, repo in set(repositories) - set(source_runs)
        ),
    }
    former_people = sorted(pk for pk in totals.lines_by_person if pk not in roster)

    def line_metric(key: str, result: MetricResult, **extra) -> FlowMetric:
        value, reason = result
        return FlowMetric(week_start, key, value, reason, {**line_evidence, **extra})

    def count_metric(key: str, value: int, **evidence) -> FlowMetric:
        return FlowMetric(week_start, key, float(value), None, evidence)

    active_engineers = active & engineering
    return [
        line_metric("bus_factor_50", bus_factor_50(totals)),
        line_metric("top_owner_share", top_owner_share(totals)),
        line_metric("ownership_hhi", ownership_hhi(totals)),
        count_metric(
            "active_contributors",
            len(active),
            window_days=ACTIVE_WINDOW_DAYS,
            roster_size=len(roster),
        ),
        count_metric("team_size_engineering", len(engineering), roster_size=len(roster)),
        line_metric("unresolved_identity_share", unresolved_identity_share(totals)),
        line_metric(
            "former_member_line_share",
            former_member_line_share(totals, roster),
            former_people=len(former_people),
        ),
        count_metric(
            "active_engineers",
            len(active_engineers),
            window_days=ACTIVE_WINDOW_DAYS,
            active_contributors=len(active),
        ),
    ]
