"""T5.7 ownership and capacity metrics, checked against hand-worked numbers."""

from datetime import date, datetime, timedelta, timezone

import pytest
from dagster import build_asset_context

from pipeline.assets.projects import OwnershipMetricsConfig, project_ownership_metrics
from pipeline.projects.metrics_ownership import (
    OWNERSHIP_METRIC_KEYS,
    BlameSummaryRow,
    CommitActivity,
    LineTotals,
    PipelineRun,
    ProjectMember,
    bus_factor_50,
    former_member_line_share,
    latest_complete_runs,
    line_totals,
    ownership_hhi,
    project_ownership_metrics as compute,
    top_owner_share,
    unresolved_identity_share,
)

AS_OF = datetime(2026, 11, 9, 4, 59, tzinfo=timezone.utc)  # Sun Nov 8, 23:59 New York
REPO = ("org", "web")

# The spec's worked example: L(A)=600, L(B)=300, L(C)=50, U=50, so T=1000, T_res=950.
SPEC = LineTotals({"A": 600, "B": 300, "C": 50}, unresolved_lines=50)


def test_spec_worked_example():
    assert bus_factor_50(SPEC) == (1.0, None)
    assert top_owner_share(SPEC) == (0.60, None)
    hhi, reason = ownership_hhi(SPEC)
    assert hhi == pytest.approx(0.50139, abs=1e-5)
    assert reason is None
    assert unresolved_identity_share(SPEC) == (0.05, None)
    # C has left the project's roster.
    assert former_member_line_share(SPEC, roster={"A", "B"}) == (0.05, None)


def test_spec_example_with_many_unresolved_lines():
    # U=600, T=1550, threshold 775: cumulative 600, 900 -> k=2.
    totals = LineTotals({"A": 600, "B": 300, "C": 50}, unresolved_lines=600)
    assert bus_factor_50(totals) == (2.0, None)


def test_bus_factor_ties_do_not_change_k():
    # Two people tied at 500 of 1000: 500 is not > 500, so k=2 whichever comes first.
    assert bus_factor_50(LineTotals({"A": 500, "B": 500}, 0)) == (2.0, None)
    # Three tied at 400 of 1200: 400, 800 > 600 -> k=2.
    assert bus_factor_50(LineTotals({"A": 400, "B": 400, "C": 400}, 0)) == (2.0, None)


def test_bus_factor_null_when_resolved_people_cannot_pass_half():
    totals = LineTotals({"A": 300, "B": 200}, unresolved_lines=500)  # 500 is not > 500
    assert bus_factor_50(totals) == (None, "too_many_unresolved")


def test_project_with_only_unresolved_authors():
    totals = LineTotals({}, unresolved_lines=120)
    assert bus_factor_50(totals) == (None, "too_many_unresolved")
    assert top_owner_share(totals) == (None, "no_resolved_authors")
    assert ownership_hhi(totals) == (None, "no_resolved_authors")
    assert unresolved_identity_share(totals) == (1.0, None)
    assert former_member_line_share(totals, roster={"A"}) == (0.0, None)


def test_no_eligible_lines_gives_no_value_not_zero():
    totals = LineTotals({}, 0)
    for metric in (bus_factor_50, top_owner_share, ownership_hhi, unresolved_identity_share):
        assert metric(totals) == (None, "no_eligible_lines")
    assert former_member_line_share(totals, roster=set()) == (None, "no_eligible_lines")


def test_hhi_single_owner_is_one():
    assert ownership_hhi(LineTotals({"A": 10}, 90)) == (1.0, None)


def test_latest_complete_run_per_repository():
    runs = [
        PipelineRun("old", "org", "web", "complete", AS_OF - timedelta(days=7)),
        PipelineRun("new", "org", "web", "complete", AS_OF - timedelta(hours=1)),
        PipelineRun("broken", "org", "web", "incomplete", None),
        PipelineRun("future", "org", "web", "complete", AS_OF + timedelta(hours=1)),
        PipelineRun("other-org", "elsewhere", "web", "complete", AS_OF - timedelta(hours=1)),
    ]
    chosen = latest_complete_runs(runs, [REPO, ("org", "api")], AS_OF)
    assert {key: run.run_id for key, run in chosen.items()} == {REPO: "new"}


def test_line_totals_skip_ineligible_rows_and_other_runs():
    rows = [
        BlameSummaryRow("r1", "org", "web", "A", True, 10),
        BlameSummaryRow("r1", "org", "web", "A", False, 999),
        BlameSummaryRow("r1", "org", "web", None, True, 5),
        BlameSummaryRow("r0", "org", "web", "A", True, 999),
    ]
    assert line_totals(rows, {"r1"}) == LineTotals({"A": 10}, 5)


def _metrics(**kwargs):
    defaults = {
        "repositories": [REPO],
        "runs": [PipelineRun("r1", "org", "web", "complete", AS_OF - timedelta(hours=2))],
        "blame_rows": [
            BlameSummaryRow("r1", "org", "web", "A", True, 600),
            BlameSummaryRow("r1", "org", "web", "B", True, 300),
            BlameSummaryRow("r1", "org", "web", "C", True, 50),
            BlameSummaryRow("r1", "org", "web", None, True, 50),
        ],
        "activity": [],
        "members": [ProjectMember("A", ("tech_lead",)), ProjectMember("B", ("engineer",))],
        "as_of": AS_OF,
    }
    defaults.update(kwargs)
    return {m.metric_key: m for m in compute(**defaults)}


def test_former_member_lines_through_the_full_calculation():
    metrics = _metrics()
    assert metrics["former_member_line_share"].value == pytest.approx(0.05)
    assert metrics["former_member_line_share"].evidence["former_people"] == 1


def test_active_pm_is_a_contributor_but_not_an_active_engineer():
    activity = [
        CommitActivity("org", "web", "A", AS_OF - timedelta(days=1), "default_branch", 12),
        CommitActivity("org", "web", "P", AS_OF - timedelta(days=2), "default_branch", 3),
    ]
    members = [
        ProjectMember("A", ("engineer",)),
        ProjectMember("B", ("engineer",)),
        ProjectMember("P", ("pm",)),
    ]
    metrics = _metrics(activity=activity, members=members)
    assert metrics["active_contributors"].value == 2
    assert metrics["active_engineers"].value == 1
    assert metrics["team_size_engineering"].value == 2


def test_activity_rules_window_source_and_repository():
    members = [ProjectMember(pk, ("engineer",)) for pk in "ABCDEF"]
    activity = [
        # counts: PR-branch commit with no line count
        CommitActivity("org", "web", "A", AS_OF - timedelta(days=3), "pr_branch", None),
        # does not count: default-branch commit that changed no eligible lines
        CommitActivity("org", "web", "B", AS_OF - timedelta(days=3), "default_branch", 0),
        # does not count: exactly 14 days before as_of (window is open at the start)
        CommitActivity("org", "web", "C", AS_OF - timedelta(days=14), "default_branch", 5),
        # counts: exactly at as_of (window is closed at the end)
        CommitActivity("org", "web", "D", AS_OF, "default_branch", 5),
        # does not count: after as_of
        CommitActivity("org", "web", "E", AS_OF + timedelta(minutes=1), "default_branch", 5),
        # does not count: a repository outside the project
        CommitActivity("org", "other", "F", AS_OF - timedelta(days=1), "default_branch", 5),
        # does not count: not on the roster
        CommitActivity("org", "web", "Z", AS_OF - timedelta(days=1), "default_branch", 5),
    ]
    metrics = _metrics(activity=activity, members=members)
    assert metrics["active_contributors"].value == 2
    assert metrics["active_engineers"].value == 2


def test_every_metric_dated_to_the_run_week():
    metrics = _metrics()
    assert set(metrics) == set(OWNERSHIP_METRIC_KEYS)
    assert {m.week_start for m in metrics.values()} == {date(2026, 11, 2)}


def test_repository_without_a_complete_run_gives_no_line_metrics():
    metrics = _metrics(runs=[])
    assert metrics["bus_factor_50"].value is None
    assert metrics["bus_factor_50"].missing_reason == "no_eligible_lines"
    assert metrics["bus_factor_50"].evidence["repositories_without_complete_run"] == ["org/web"]


def test_asset_on_sample_fixture():
    rows = project_ownership_metrics(build_asset_context(), OwnershipMetricsConfig())
    by_key = {row.metric_key: row for row in rows}

    assert len(rows) == len(OWNERSHIP_METRIC_KEYS)
    assert {row.project_pk for row in rows} == {"demo-project"}
    assert {row.week_start for row in rows} == {date(2026, 11, 2)}
    # Fixture lines across both repositories equal the spec example.
    assert by_key["bus_factor_50"].value == 1
    assert by_key["top_owner_share"].value == pytest.approx(0.60)
    assert by_key["ownership_hhi"].value == pytest.approx(0.50139, abs=1e-5)
    assert by_key["unresolved_identity_share"].value == pytest.approx(0.05)
    assert by_key["former_member_line_share"].value == pytest.approx(0.05)
    # A (tech lead), B (PR branch) and P (PM) are active; D changed no eligible lines.
    assert by_key["active_contributors"].value == 3
    assert by_key["active_engineers"].value == 2
    assert by_key["team_size_engineering"].value == 3
