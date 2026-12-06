import { SURVEY_QUESTIONS } from "../config/surveyQuestions";
import type { SurveyRole } from "../models/MonthlySurveyAssignment";
import type { ISurveyResponse } from "../models/SurveyResponse";
import type { ISurveyRound } from "../models/SurveyRound";

export interface SurveyScoreGroup {
    projectPk: string;
    rateeRole: SurveyRole;
}

type ScoreRound = Pick<ISurveyRound, "roundId" | "month">;
type ScoreResponse = Pick<ISurveyResponse, "roundId" | "projectPk" | "rateeRole" | "respondentPk" | "answers">;

export interface SurveyScoreReport extends SurveyScoreGroup {
    overallScore: number | null;
    change: number | null;
    months: {
        month: string;
        score: number | null;
        submissionCount: number;
        criteria: { key: string; text: string; score: number | null; reviewerCount: number }[];
    }[];
}

function mean(scores: number[]): number | null {
    return scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null;
}

export function calculateSurveyScores(
    groups: SurveyScoreGroup[],
    rounds: ScoreRound[],
    responses: ScoreResponse[],
): SurveyScoreReport[] {
    const chronologicalRounds = [...rounds].sort((a, b) => a.month.localeCompare(b.month));
    return groups.map(({ projectPk, rateeRole }) => {
        const months = chronologicalRounds.map(({ roundId, month }) => {
            const submissions = responses.filter(response =>
                response.roundId === roundId && response.projectPk === projectPk && response.rateeRole === rateeRole,
            );
            const criteria = SURVEY_QUESTIONS[rateeRole].map(question => {
                const ratings = new Map<string, number>();
                for (const submission of submissions) {
                    const value = submission.answers.find(answer => answer.questionKey === question.key)?.value;
                    if (value === 1 || value === 2 || value === 3) {
                        ratings.set(submission.respondentPk, value);
                    }
                }
                return { ...question, score: mean([...ratings.values()]), reviewerCount: ratings.size };
            });
            return {
                month,
                score: mean(criteria.flatMap(({ score }) => score === null ? [] : [score])),
                submissionCount: new Set(submissions.map(({ respondentPk }) => respondentPk)).size,
                criteria,
            };
        });
        const scoredMonths = months.flatMap(({ score }) => score === null ? [] : [score]);
        const firstScore = scoredMonths[0];
        const lastScore = scoredMonths[scoredMonths.length - 1];
        return {
            projectPk,
            rateeRole,
            overallScore: mean(scoredMonths),
            change: scoredMonths.length >= 2 && firstScore !== undefined && lastScore !== undefined
                ? lastScore - firstScore : null,
            months,
        };
    });
}
