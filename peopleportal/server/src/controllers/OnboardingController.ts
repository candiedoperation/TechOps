import * as express from "express";
import {
    Body,
    Controller,
    Get,
    Path,
    Post,
    Put,
    Request,
    Route,
    Security,
    SuccessResponse,
    Tags,
} from "tsoa";
import { OnboardingGuide } from "../models/Onboarding";
import {
    OnboardingService,
    OnboardingState,
    OnboardingTemplateView,
} from "../services/OnboardingService";
import { ResourceAccessError } from "../utils/errors";

@Route("/api/onboarding")
@Tags("Member Onboarding")
export class OnboardingController extends Controller {
    private service = new OnboardingService();

    private viewer(req: express.Request, mutation = false): number {
        const userPk = req.session.authorizedUser?.pk;
        if (!userPk) throw new ResourceAccessError(401, "Sign in to continue.");
        if (mutation) {
            const origin = req.get("origin");
            const base =
                process.env.PEOPLEPORTAL_WEBUI_ORIGIN ||
                process.env.PEOPLEPORTAL_BASE_URL;
            if (
                req.get("sec-fetch-site") === "cross-site" ||
                (origin && (!base || origin !== new URL(base).origin))
            )
                throw new ResourceAccessError(
                    403,
                    "Use People Portal to change onboarding.",
                );
        }
        return userPk;
    }

    @Get("status")
    @Security("oidc")
    @SuccessResponse(200)
    async status(
        @Request() req: express.Request,
    ): Promise<{ pending: boolean }> {
        return {
            pending: (await this.service.getMine(this.viewer(req), false))
                .pending,
        };
    }

    @Get("me")
    @Security("oidc")
    @SuccessResponse(200)
    async mine(@Request() req: express.Request): Promise<OnboardingState> {
        return this.service.getMine(this.viewer(req), false);
    }

    /** Explicit opt-in for members who predate the rollout. */
    @Post("start")
    @Security("oidc")
    @SuccessResponse(200)
    async start(@Request() req: express.Request): Promise<OnboardingState> {
        return this.service.getMine(this.viewer(req, true), true);
    }

    @Post("steps/complete")
    @Security("oidc")
    @SuccessResponse(204)
    async complete(
        @Request() req: express.Request,
        @Body() body: { scope: string; stepId: string },
    ): Promise<void> {
        await this.service.completeStep(
            this.viewer(req, true),
            body.scope,
            body.stepId,
        );
    }

    @Get("teams/{teamId}/template")
    @Security("oidc")
    @SuccessResponse(200)
    async template(
        @Request() req: express.Request,
        @Path() teamId: string,
    ): Promise<OnboardingTemplateView> {
        return this.service.getTemplate(this.viewer(req), teamId);
    }

    @Put("teams/{teamId}/template")
    @Security("oidc")
    @SuccessResponse(200)
    async save(
        @Request() req: express.Request,
        @Path() teamId: string,
        @Body() body: { version: number; guide: OnboardingGuide },
    ): Promise<OnboardingTemplateView> {
        return this.service.saveDraft(
            this.viewer(req, true),
            teamId,
            body.version,
            body.guide,
        );
    }

    @Post("teams/{teamId}/publish")
    @Security("oidc")
    @SuccessResponse(200)
    async publish(
        @Request() req: express.Request,
        @Path() teamId: string,
        @Body() body: { version: number },
    ): Promise<OnboardingTemplateView> {
        return this.service.publish(
            this.viewer(req, true),
            teamId,
            body.version,
        );
    }
}
