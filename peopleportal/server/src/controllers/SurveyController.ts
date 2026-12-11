import * as express from "express";
import { isObjectIdOrHexString } from "mongoose";
import {
    Body,
    Controller,
    Get,
    Path,
    Post,
    Query,
    Request,
    Route,
    Security,
    SuccessResponse,
    Tags,
} from "tsoa";
import { SurveyAssignment } from "../models/SurveyAssignment";
import { SurveyAssignmentBatch } from "../models/SurveyAssignmentBatch";
import {
    buildSurveyPairings,
    SurveyPairing,
} from "../utils/survey-assignments";
import { CustomValidationError, ResourceAccessError } from "../utils/errors";
import { loadSurveySnapshot } from "../utils/survey-snapshot";
import { AuthentikClient } from "../clients/AuthentikClient";
import { MonthlySurveyAssignment, SurveyRole } from "../models/MonthlySurveyAssignment";
import { ISurveyAnswer, SurveyResponse } from "../models/SurveyResponse";
import { SurveyRound } from "../models/SurveyRound";
import { calculateSurveyScores, SurveyScoreGroup, SurveyScoreReport } from "../utils/survey-scores";
import { SURVEY_QUESTIONS, SURVEY_VERSION } from "../config/surveyQuestions";

interface SurveyCard {
    assignmentId: string;
    roundId: string;
    ratee: { name: string; role: SurveyRole };
    project: { name: string };
    questions: {
        key: string;
        text: string;
        options: { value: number | null; label: string }[];
    }[];
}

interface SubmitSurveyRequest {
    // Validate raw JSON values in the controller since tsoa coerces literal enums.
    answers: { questionKey: string; value: unknown }[];
}

interface GenerateSurveyAssignmentsRequest {
    semester: string;
    snapshotRunId: string;
}

@Route("/api/surveys")
@Tags("Surveys")
export class SurveyController extends Controller {
    /** Card data for the signed-in respondent; never includes survey responses. */
    @Get("me")
    @Security("oidc")
    @SuccessResponse("200", "Pending assignments retrieved")
    public async getPendingAssignments(
        @Request() req: express.Request,
    ): Promise<{ assignments: SurveyCard[] }> {
        const respondentPk = req.session?.authorizedUser?.pk;
        if (respondentPk === undefined || respondentPk === null) {
            throw new ResourceAccessError(401, "Sign in to view your surveys");
        }
        const now = new Date();
        const rounds = await SurveyRound.find({
            status: "open", opensAt: { $lte: now }, closesAt: { $gt: now },
        }).select({ roundId: 1, surveyVersion: 1 }).lean();
        if (!rounds.length) return { assignments: [] };
        const assignments = await MonthlySurveyAssignment.find({
            respondentPk: String(respondentPk),
            status: "pending",
            roundId: { $in: rounds.map(round => round.roundId) },
        }).select({ _id: 1, roundId: 1, projectPk: 1, rateePk: 1, rateeRole: 1, questionKeys: 1 })
            .sort({ roundId: 1, projectPk: 1, rateePk: 1 }).lean();
        if (!assignments.length) return { assignments: [] };

        const submittedIds = new Set((await SurveyResponse.find({
            assignmentId: { $in: assignments.map(assignment => assignment._id) },
        }).select({ assignmentId: 1 }).lean()).map(response => String(response.assignmentId)));

        const client = new AuthentikClient();
        // Cache display lookups within this request for people on multiple cards.
        const names = new Map<string, Promise<string>>();
        const projects = new Map<string, Promise<string>>();
        const cards: SurveyCard[] = [];
        for (const assignment of assignments) {
            if (submittedIds.has(String(assignment._id))) continue;
            const round = rounds.find(candidate => candidate.roundId === assignment.roundId)!;
            if (round.surveyVersion !== SURVEY_VERSION) {
                throw new ResourceAccessError(503, "Unsupported survey question version");
            }
            const definitions = SURVEY_QUESTIONS[assignment.rateeRole];
            const questions = assignment.questionKeys.map(key => {
                const question = definitions?.find(candidate => candidate.key === key);
                if (!question) throw new ResourceAccessError(503, "Unknown survey question");
                return { ...question, options: [
                    { value: 1, label: "Below expectations" },
                    { value: 2, label: "Met expectations" },
                    { value: 3, label: "Exceeded expectations" },
                    { value: null, label: "Not enough interaction to say" },
                ] };
            });
            if (!names.has(assignment.rateePk)) {
                names.set(assignment.rateePk, client.getUserInfo(Number(assignment.rateePk)).then(user => user.name));
            }
            if (!projects.has(assignment.projectPk)) {
                projects.set(assignment.projectPk, client.getGroupInfo(assignment.projectPk, {
                    includeUsers: false, includeChildren: false, disableSubteamMemberPopulate: true,
                }).then(project => project.attributes.friendlyName || project.name));
            }
            const [name, projectName] = await Promise.all([
                names.get(assignment.rateePk)!, projects.get(assignment.projectPk)!,
            ]);
            cards.push({ assignmentId: String(assignment._id), roundId: assignment.roundId,
                ratee: { name, role: assignment.rateeRole }, project: { name: projectName }, questions });
        }
        return { assignments: cards };
    }

    /** Submit one response for a monthly assignment owned by the caller. */
    @Post("assignments/{assignmentId}")
    @Security("oidc")
    @SuccessResponse(204)
    public async submitAssignment(
        @Request() req: express.Request,
        @Path() assignmentId: string,
        @Body() body: SubmitSurveyRequest,
    ): Promise<void> {
        const respondentPk = req.session?.authorizedUser?.pk;
        if (respondentPk === undefined || respondentPk === null) {
            throw new ResourceAccessError(401, "Sign in to submit your survey");
        }
        const assignment = isObjectIdOrHexString(assignmentId)
            ? await MonthlySurveyAssignment.findOne({
                _id: assignmentId,
                respondentPk: String(respondentPk),
            }).lean()
            : null;
        if (!assignment) {
            throw new ResourceAccessError(404, "Survey assignment not found");
        }
        if (assignment.status === "submitted") {
            throw new ResourceAccessError(409, "Survey assignment already submitted");
        }

        const markSubmitted = (submittedAt: Date) => MonthlySurveyAssignment.updateOne(
            { _id: assignment._id, status: "pending" },
            { $set: { status: "submitted", submittedAt } },
        );

        // The unique response is the submission record. A retry can repair the
        // assignment status if the process stopped after saving the response.
        const existing = await SurveyResponse.findOne({ assignmentId: assignment._id })
            .select({ submittedAt: 1 }).lean();
        if (existing) {
            await markSubmitted(existing.submittedAt);
            throw new ResourceAccessError(409, "Survey assignment already submitted");
        }

        const remaining = new Set(assignment.questionKeys);
        const answers: ISurveyAnswer[] = [];
        for (const { questionKey, value } of body.answers) {
            if (!remaining.delete(questionKey)) {
                throw new CustomValidationError(400, "Unexpected or duplicate survey question");
            }
            if (value !== 1 && value !== 2 && value !== 3 && value !== null) {
                throw new CustomValidationError(400, "Invalid survey answer value");
            }
            answers.push({ questionKey, value });
        }
        if (remaining.size > 0) {
            throw new CustomValidationError(400, "Answer every assigned survey question");
        }

        await SurveyResponse.init();
        const submittedAt = new Date();
        const roundOpen = await SurveyRound.exists({
            roundId: assignment.roundId,
            status: "open",
            opensAt: { $lte: submittedAt },
            closesAt: { $gt: submittedAt },
        });
        if (!roundOpen) {
            throw new ResourceAccessError(409, "Survey round is closed");
        }
        try {
            await SurveyResponse.create({
                assignmentId: assignment._id,
                roundId: assignment.roundId,
                projectPk: assignment.projectPk,
                respondentPk: assignment.respondentPk,
                respondentRole: assignment.respondentRole,
                rateePk: assignment.rateePk,
                rateeRole: assignment.rateeRole,
                answers,
                submittedAt,
            });
        } catch (error) {
            if ((error as { code?: number })?.code === 11000) {
                throw new ResourceAccessError(409, "Survey assignment already submitted");
            }
            throw error;
        }
        await markSubmitted(submittedAt);
    }

    /** Read aggregate lead survey scores for a semester. */
    @Get("leads/{leadPk}/scores")
    @Security("executive")
    @SuccessResponse("200", "Survey scores retrieved")
    public async getLeadScores(
        @Path() leadPk: string,
        @Query() semester: string,
    ): Promise<{ reports: SurveyScoreReport[] }> {
        const season = /^(FALL|SPRING)-(\d{4})$/.exec(semester);
        if (!season) throw new CustomValidationError(400, "Use FALL-YYYY or SPRING-YYYY");
        if (!/^\d+$/.test(leadPk)) throw new CustomValidationError(400, "Invalid lead ID");

        const rounds = await SurveyRound.find({
            seasonType: season[1],
            seasonYear: Number(season[2]),
        }).select({ roundId: 1, month: 1, surveyVersion: 1 }).lean();
        if (!rounds.length) return { reports: [] };

        const scope = {
            roundId: { $in: rounds.map(round => round.roundId) },
            rateePk: leadPk,
            rateeRole: { $in: ["tech_lead", "project_lead"] },
        };
        const assignments = await MonthlySurveyAssignment.find(scope)
            .select({ roundId: 1, projectPk: 1, rateeRole: 1 })
            .sort({ projectPk: 1, rateeRole: 1 }).lean();
        if (!assignments.length) return { reports: [] };

        const assignedRounds = new Set(assignments.map(({ roundId }) => roundId));
        if (rounds.some(round => assignedRounds.has(round.roundId) && round.surveyVersion !== SURVEY_VERSION)) {
            throw new ResourceAccessError(503, "Unsupported survey question version");
        }

        const groups = new Map<string, SurveyScoreGroup>();
        for (const { projectPk, rateeRole } of assignments) {
            groups.set(JSON.stringify([projectPk, rateeRole]), { projectPk, rateeRole });
        }
        const responses = await SurveyResponse.find(scope)
            .select({ roundId: 1, projectPk: 1, rateeRole: 1, respondentPk: 1, answers: 1 }).lean();
        return { reports: calculateSurveyScores([...groups.values()], rounds, responses) };
    }

    /** Generate from one explicitly selected, completed semester-end snapshot. */
    @Post("projects/{projectPk}/assignments")
    @Security("executive")
    @SuccessResponse("200", "Assignments generated")
    public async generateAssignments(
        @Request() req: express.Request,
        @Path() projectPk: string,
        @Body() body: GenerateSurveyAssignmentsRequest,
    ): Promise<{ assignments: SurveyPairing[] }> {
        const { semester, snapshotRunId } = body;
        if (!/^(FALL|SPRING)-\d{4}$/.test(semester)) {
            throw new CustomValidationError(
                400,
                "Use FALL-YYYY or SPRING-YYYY",
            );
        }
        const snapshot = await loadSurveySnapshot(
            snapshotRunId,
            projectPk,
            semester,
        );
        const pairings = buildSurveyPairings(
            semester,
            projectPk,
            snapshot.members,
        );
        const incompatible = await SurveyAssignment.exists({
            semester,
            projectPk,
            $or: [
                { snapshotRunId: { $ne: snapshot.runId } },
                { snapshotSha256: { $ne: snapshot.sha256 } },
            ],
        });
        if (incompatible)
            throw new ResourceAccessError(
                409,
                "Assignments already exist from live data or a different snapshot; review them before generating again",
            );
        // Establish the unique index before writes, including concurrent generation.
        await SurveyAssignment.init();
        await SurveyAssignmentBatch.init();
        const scope = { semester, projectPk };
        let batch;
        try {
            batch = await SurveyAssignmentBatch.findOneAndUpdate(
                scope,
                {
                    $setOnInsert: {
                        ...scope,
                        snapshotRunId: snapshot.runId,
                        snapshotSha256: snapshot.sha256,
                    },
                },
                { upsert: true, new: true },
            );
        } catch (error: any) {
            if (error?.code !== 11000) throw error;
            batch = await SurveyAssignmentBatch.findOne(scope);
        }
        if (
            !batch ||
            batch.snapshotRunId !== snapshot.runId ||
            batch.snapshotSha256 !== snapshot.sha256
        ) {
            throw new ResourceAccessError(
                409,
                "This project and semester are already pinned to another snapshot",
            );
        }
        const generatedAt = new Date();
        for (const pairing of pairings) {
            try {
                await SurveyAssignment.updateOne(
                    pairing,
                    {
                        $setOnInsert: {
                            ...pairing,
                            snapshotRunId: snapshot.runId,
                            snapshotSha256: snapshot.sha256,
                            snapshotRetrievedAt: new Date(snapshot.retrievedAt),
                            createdBy: req.session.authorizedUser!.pk,
                            createdAt: generatedAt,
                            updatedAt: generatedAt,
                        },
                    },
                    { upsert: true, timestamps: false },
                );
            } catch (error: any) {
                // Another request may have inserted the same unique pairing.
                if (error?.code !== 11000) throw error;
            }
        }
        return { assignments: pairings };
    }

    /** Respondents can see only their own assignments, including past semesters. */
    @Get("assignments/mine")
    @Security("oidc")
    @SuccessResponse("200", "Assignments retrieved")
    public async getMyAssignments(
        @Request() req: express.Request,
        @Query() semester: string,
    ): Promise<{ assignments: SurveyPairing[] }> {
        if (!/^(FALL|SPRING)-\d{4}$/.test(semester)) {
            throw new CustomValidationError(
                400,
                "Use FALL-YYYY or SPRING-YYYY",
            );
        }
        const assignments = await SurveyAssignment.find({
            semester,
            respondentPk: req.session.authorizedUser!.pk,
            snapshotRunId: { $exists: true },
            snapshotSha256: { $exists: true },
        })
            .select({
                _id: 0,
                semester: 1,
                projectPk: 1,
                respondentPk: 1,
                techLeadPk: 1,
            })
            .sort({ projectPk: 1, techLeadPk: 1 })
            .lean();
        return { assignments };
    }
}
