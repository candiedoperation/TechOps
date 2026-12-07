"""Load T5.7 inputs from a JSON file shaped like the real source tables.

This is the temporary stand-in for reading horizon_gt_features.pipeline_runs,
blame_commit_summary (T2.5), member_commit_activity (T2.6) and the T1.1 tables
project_repositories and project_members, most of which do not exist yet. Each
JSON row uses the real column names, so swapping this for database queries
later does not change the metric code.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

from .metrics_ownership import (
    BlameSummaryRow,
    CommitActivity,
    PipelineRun,
    ProjectMember,
    RepositoryKey,
)

SAMPLE_FIXTURE = Path(__file__).parent / "fixtures" / "ownership_metrics_sample.json"


@dataclass(frozen=True)
class ProjectOwnershipInputs:
    project_pk: str
    repositories: list[RepositoryKey]
    members: list[ProjectMember]


@dataclass(frozen=True)
class OwnershipSource:
    as_of: datetime | None
    projects: list[ProjectOwnershipInputs]
    runs: list[PipelineRun]
    blame_rows: list[BlameSummaryRow]
    activity: list[CommitActivity]


def _aware(text: str | None) -> datetime | None:
    if text is None:
        return None
    moment = datetime.fromisoformat(text)
    if moment.tzinfo is None:
        raise ValueError(f"timestamp {text!r} has no time zone offset")
    return moment


def parse_ownership_source(payload: dict) -> OwnershipSource:
    projects = [
        ProjectOwnershipInputs(
            project_pk=project["project_pk"],
            repositories=[
                (row["organization"], row["repository"]) for row in project.get("repositories", [])
            ],
            members=[
                ProjectMember(row["authentik_user_pk"], tuple(row.get("roles", [])))
                for row in project.get("members", [])
            ],
        )
        for project in payload["projects"]
    ]
    runs = [
        PipelineRun(
            run_id=row["run_id"],
            organization=row["organization"],
            repository=row["repository"],
            status=row["status"],
            completed_at=_aware(row.get("completed_at")),
        )
        for row in payload.get("pipeline_runs", [])
    ]
    blame_rows = [
        BlameSummaryRow(
            run_id=row["run_id"],
            organization=row["organization"],
            repository=row["repository"],
            authentik_user_pk=row.get("authentik_user_pk"),
            eligible=bool(row["eligible"]),
            line_count=int(row["line_count"]),
        )
        for row in payload.get("blame_commit_summary", [])
    ]
    activity = [
        CommitActivity(
            organization=row["organization"],
            repository=row["repository"],
            authentik_user_pk=row["authentik_user_pk"],
            activity_at=_aware(row["activity_at"]),
            source=row["source"],
            eligible_lines_changed=row.get("eligible_lines_changed"),
        )
        for row in payload.get("member_commit_activity", [])
    ]
    return OwnershipSource(_aware(payload.get("as_of")), projects, runs, blame_rows, activity)


def load_ownership_source(path: Path | str = SAMPLE_FIXTURE) -> OwnershipSource:
    return parse_ownership_source(json.loads(Path(path).read_text(encoding="utf-8")))
