const assert = require("node:assert/strict");
const { test } = require("node:test");
const { calculateSurveyScores } = require("../../dist/utils/survey-scores");

test("lead scores weight criteria and months equally and retain gaps and reviewer counts", () => {
    const group = { projectPk: "project", rateeRole: "tech_lead" };
    const rounds = ["11", "09", "10", "12"].map(month => ({
        roundId: month,
        month: `2026-${month}`,
    }));
    const response = (roundId, respondentPk, communication, guidance) => ({
        ...group, roundId, respondentPk,
        answers: [
            { questionKey: "lead_communication", value: communication },
            { questionKey: "lead_guidance", value: guidance },
        ],
    });
    const [report, other] = calculateSurveyScores(
        [group, { ...group, projectPk: "other" }],
        rounds,
        [
            response("09", "a", 3, 1),
            response("09", "b", 2, 3),
            response("09", "c", null, 2),
            response("10", "a", null, null),
            response("11", "a", 3, 3),
            { ...response("09", "d", 1, 1), projectPk: "other" },
        ],
    );
    assert.deepEqual(report.months.map(month => [month.month, month.score, month.submissionCount]), [
        ["2026-09", 2.25, 3],
        ["2026-10", null, 1],
        ["2026-11", 3, 1],
        ["2026-12", null, 0],
    ]);
    const communication = report.months[0].criteria.find(criterion => criterion.key === "lead_communication");
    assert.equal(communication.score, 2.5);
    assert.equal(communication.reviewerCount, 2);
    assert.equal(report.overallScore, 2.625);
    assert.equal(report.change, 0.75);
    assert.equal(other.overallScore, 1);
    assert.equal(other.change, null);
});

test("the endpoint scopes saved responses to the requested lead and semester", async t => {
    const { SurveyController } = require("../../dist/controllers/SurveyController");
    const { SurveyRound } = require("../../dist/models/SurveyRound");
    const { MonthlySurveyAssignment } = require("../../dist/models/MonthlySurveyAssignment");
    const { SurveyResponse } = require("../../dist/models/SurveyResponse");
    const { SURVEY_VERSION } = require("../../dist/config/surveyQuestions");
    const round = { roundId: "fall", month: "2026-09", surveyVersion: SURVEY_VERSION };
    const assignment = { roundId: round.roundId, projectPk: "project", rateeRole: "tech_lead", status: "pending" };
    const expectedScope = {
        roundId: { $in: ["fall"] },
        rateePk: "42",
        rateeRole: { $in: ["tech_lead", "project_lead"] },
    };
    t.mock.method(SurveyRound, "find", filter => {
        assert.deepEqual(filter, { seasonType: "FALL", seasonYear: 2026 });
        return { select: () => ({ lean: async () => [round] }) };
    });
    t.mock.method(MonthlySurveyAssignment, "find", filter => {
        assert.deepEqual(filter, expectedScope);
        return { select: () => ({ sort: () => ({ lean: async () => [assignment] }) }) };
    });
    t.mock.method(SurveyResponse, "find", filter => {
        assert.deepEqual(filter, expectedScope);
        return { select: () => ({ lean: async () => [{
            ...assignment,
            respondentPk: "private-reviewer",
            answers: [{ questionKey: "lead_design", value: 3 }],
        }] }) };
    });

    const controller = new SurveyController();
    await assert.rejects(() => controller.getLeadScores("42", "2026"), { status: 400 });
    const result = await controller.getLeadScores("42", "FALL-2026");
    assert.equal(result.reports[0].months[0].score, 3);
    assert.equal(result.reports[0].months[0].submissionCount, 1);
    assert.equal(JSON.stringify(result).includes("private-reviewer"), false);
});
