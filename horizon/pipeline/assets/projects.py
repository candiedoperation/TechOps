"""Track 5 project-health assets.

T5.5 and T5.6 for now read FAKE DATA from a JSON fixture (see
pipeline/projects/flow_source.py), because the T1.1 PR tables do not exist yet.
T5.7 does the same (pipeline/projects/ownership_source.py) until T1.1, T2.5 and
T2.6 exist.
"""

from dataclasses import dataclass
from datetime import date, datetime, timezone

from dagster import AssetExecutionContext, Config, MetadataValue, asset

from ..projects.flow_source import SAMPLE_FIXTURE, FlowSource, load_flow_source
from ..projects.metrics_flow import FlowMetric, project_flow_metrics as compute_flow_metrics
from ..projects.metrics_ownership import project_ownership_metrics as compute_ownership_metrics
from ..projects.metrics_review import project_review_metrics as compute_review_metrics
from ..projects.ownership_source import SAMPLE_FIXTURE as OWNERSHIP_SAMPLE_FIXTURE
from ..projects.ownership_source import load_ownership_source


@dataclass(frozen=True)
class ProjectMetricRow:
    """One horizon_projects.project_metrics row, minus run_id (added on write)."""

    project_pk: str
    week_start: date
    metric_key: str
    value: float | None
    missing_reason: str | None
    evidence: dict


class FlowMetricsConfig(Config):
    """Where the PRs come from until T1.1 lands, and the run's as_of time."""

    source_path: str = str(SAMPLE_FIXTURE)
    as_of: str | None = None  # ISO time; defaults to the fixture's as_of, then now


class ReviewMetricsConfig(FlowMetricsConfig):
    """Same inputs as T5.5."""


def _source_and_as_of(config: FlowMetricsConfig) -> tuple[FlowSource, datetime]:
    source = load_flow_source(config.source_path)
    if config.as_of:
        return source, datetime.fromisoformat(config.as_of)
    return source, source.as_of or datetime.now(timezone.utc)


def _output_metadata(context, config, as_of, source, rows) -> None:
    context.add_output_metadata(
        {
            "source": MetadataValue.path(config.source_path),
            "as_of": MetadataValue.text(as_of.isoformat()),
            "projects": MetadataValue.int(len(source.projects)),
            "rows": MetadataValue.int(len(rows)),
        }
    )


def _row(project_pk: str, metric: FlowMetric) -> ProjectMetricRow:
    return ProjectMetricRow(
        project_pk=project_pk,
        week_start=metric.week_start,
        metric_key=metric.metric_key,
        value=metric.value,
        missing_reason=metric.missing_reason,
        evidence=metric.evidence,
    )


@asset(
    group_name="08_project_metrics",
    description=(
        "T5.5 weekly engineering-flow metrics per project: PRs opened and merged, "
        "open PRs and their age, time to first review, time to merge. Reads a "
        "JSON fixture until the T1.1 PR tables exist."
    ),
)
def project_flow_metrics(
    context: AssetExecutionContext, config: FlowMetricsConfig
) -> list[ProjectMetricRow]:
    source, as_of = _source_and_as_of(config)
    rows = [
        _row(project.project_pk, metric)
        for project in source.projects
        for metric in compute_flow_metrics(project.pull_requests, project.window_start, as_of)
    ]
    _output_metadata(context, config, as_of, source, rows)
    return rows


@asset(
    group_name="08_project_metrics",
    description=(
        "T5.6 weekly review-quality metrics per project: share of merged PRs "
        "without review, share of reviewed PRs with changes requested, reviews "
        "per merged PR, distinct reviewers. Reads a JSON fixture until the T1.1 "
        "PR tables exist."
    ),
)
def project_review_metrics(
    context: AssetExecutionContext, config: ReviewMetricsConfig
) -> list[ProjectMetricRow]:
    source, as_of = _source_and_as_of(config)
    rows = [
        _row(project.project_pk, metric)
        for project in source.projects
        for metric in compute_review_metrics(project.pull_requests, project.window_start, as_of)
    ]
    _output_metadata(context, config, as_of, source, rows)
    return rows


class OwnershipMetricsConfig(Config):
    """Where the T5.7 inputs come from until T1.1, T2.5 and T2.6 land, and the run's as_of."""

    source_path: str = str(OWNERSHIP_SAMPLE_FIXTURE)
    as_of: str | None = None  # ISO time; defaults to the fixture's as_of, then now


@asset(
    group_name="08_project_metrics",
    description=(
        "T5.7 ownership and capacity metrics per project for the run's week: bus "
        "factor, top owner share, ownership HHI, active contributors and engineers, "
        "engineering team size, unresolved and former-member line shares. Reads a "
        "JSON fixture until the T1.1, T2.5 and T2.6 tables exist."
    ),
)
def project_ownership_metrics(
    context: AssetExecutionContext, config: OwnershipMetricsConfig
) -> list[ProjectMetricRow]:
    source = load_ownership_source(config.source_path)
    if config.as_of:
        as_of = datetime.fromisoformat(config.as_of)
    else:
        as_of = source.as_of or datetime.now(timezone.utc)
    rows = [
        _row(project.project_pk, metric)
        for project in source.projects
        for metric in compute_ownership_metrics(
            repositories=project.repositories,
            runs=source.runs,
            blame_rows=source.blame_rows,
            activity=source.activity,
            members=project.members,
            as_of=as_of,
        )
    ]
    _output_metadata(context, config, as_of, source, rows)
    return rows
