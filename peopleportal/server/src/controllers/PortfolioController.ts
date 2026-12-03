/**
  People Portal Server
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

import * as express from "express";
import {
    Body,
    Controller,
    Delete,
    Get,
    Patch,
    Path,
    Post,
    Request,
    Route,
    Security,
    SuccessResponse,
    Tags,
} from "tsoa";
import { AuthentikClient } from "../clients/AuthentikClient";
import {
    GetGroupInfoResponse,
    PortfolioSettings,
} from "../clients/AuthentikClient/models";
import { AuthorizedUser } from "../clients/OpenIdClient";
import { CustomValidationError } from "../utils/errors";
import {
    GrantAwardRequest,
    PORTFOLIO_MAX_AWARDS,
    PortfolioSettingsAward,
    PortfolioSettingsResponse,
    PublicPortfolioResponse,
    UpdatePortfolioSettingsRequest,
    applyPortfolioSettingsUpdate,
    collectMemberRoles,
    makeAward,
    normalizeAwards,
    normalizePortfolioSettings,
    publicAward,
    sortAwards,
} from "../utils/portfolio";
import { loadPublicPortfolio } from "../utils/portfolio-loader";

/**
 * One response for every reason a portfolio is not shown (no such user, not
 * an onboarded member, or not opted in), so the endpoint cannot be used to
 * learn who is in the club.
 */
function portfolioNotFound(): CustomValidationError {
    return new CustomValidationError(404, "Portfolio not found");
}

/* An award as a lead sees it while managing a member */
export interface ManagedAward extends PortfolioSettingsAward {
    /* Granted through this team, so this team may revoke it */
    revocable: boolean;
}

interface BindleRequest {
    bindle?: { teamInfo: GetGroupInfoResponse };
}

@Route("/api/portfolio")
export class PortfolioController extends Controller {
    private readonly authentikClient: AuthentikClient;

    constructor() {
        super();
        this.authentikClient = new AuthentikClient();
    }

    /**
     * Returns a member's public, club-verified portfolio: their roles by
     * season (current and past), awards, projects, and the section they wrote
     * themselves. Requires no sign-in. Members are private by default and
     * only appear here after opting in.
     *
     * @param username People Portal Username
     * @returns Public Portfolio
     */
    @Get("{username}")
    @Tags("Member Portfolio")
    @SuccessResponse(200)
    async getPublicPortfolio(
        @Path() username: string,
    ): Promise<PublicPortfolioResponse> {
        const portfolio = await loadPublicPortfolio(
            this.authentikClient,
            username,
        );
        if (!portfolio) throw portfolioNotFound();
        return portfolio;
    }

    private async signedInMember(req: express.Request) {
        const authorizedUser = (req as any).session
            .authorizedUser as AuthorizedUser;
        return this.authentikClient.getUserInfoFromEmail(authorizedUser.email);
    }

    /**
     * Returns the signed-in member's own portfolio settings, with every role
     * and award they can show or hide. The member is taken from the session.
     *
     * @param req Express Request Object
     * @returns Settings, roles and awards
     */
    @Get("me/settings")
    @Tags("Member Portfolio")
    @SuccessResponse(200)
    @Security("oidc")
    async getPortfolioSettings(
        @Request() req: express.Request,
    ): Promise<PortfolioSettingsResponse> {
        const caller = await this.signedInMember(req);
        const { memberships } =
            await this.authentikClient.getTeamMembershipsForUsername(
                caller.username,
            );

        return {
            settings: normalizePortfolioSettings(caller.attributes?.portfolio),
            roles: collectMemberRoles({
                roles: caller.attributes?.roles,
                memberships,
                roleHistory: caller.attributes?.roleHistory,
                now: new Date(),
            }),
            awards: sortAwards(normalizeAwards(caller.attributes?.awards)).map(
                (a) => ({ id: a.id, ...publicAward(a) }),
            ),
        };
    }

    /**
     * Updates the signed-in member's own portfolio settings: whether the
     * public page is on, which roles and awards it leaves out, and the
     * member-written headline and links. The member is always taken from the
     * session, never from the request.
     *
     * @param req Express Request Object
     * @param body Settings to change; omitted fields keep their value
     * @returns The member's settings after the update
     */
    @Patch("me/settings")
    @Tags("Member Portfolio")
    @SuccessResponse(200)
    @Security("oidc")
    async updatePortfolioSettings(
        @Request() req: express.Request,
        @Body() body: UpdatePortfolioSettingsRequest,
    ): Promise<PortfolioSettings> {
        const caller = await this.signedInMember(req);
        const nextSettings = applyPortfolioSettingsUpdate(
            normalizePortfolioSettings(caller.attributes?.portfolio),
            body ?? {},
        );

        await this.authentikClient.updateUserAttributes(Number(caller.pk), {
            portfolio: nextSettings,
        });

        return nextSettings;
    }

    /**
     * Resolves the root team behind a bindle-checked team and confirms the
     * member belongs to it (the root or any of its subteams). Awards are
     * only granted to and revoked from a team's own members.
     */
    private async teamMember(
        req: express.Request,
        teamId: string,
        userPk: number,
    ) {
        const teamInfo =
            (req as BindleRequest).bindle?.teamInfo ??
            (await this.authentikClient.getGroupInfo(teamId));
        const rootTeam = teamInfo.parentPk
            ? await this.authentikClient.getGroupInfo(teamInfo.parentPk)
            : teamInfo;

        const family = new Set([rootTeam.pk, ...rootTeam.subteamPkList]);
        if (!Number.isInteger(userPk) || userPk <= 0)
            throw new CustomValidationError(404, "Member not found");
        const member = await this.authentikClient.getUserInfo(userPk);
        if (!member.groups.some((groupPk) => family.has(groupPk)))
            throw new CustomValidationError(
                404,
                "This person isn't a member of this team.",
            );
        return { rootTeam, member };
    }

    /**
     * Team owners pass the bindle check for their own team, so without this a
     * member who owns a team could grant (or revoke) their own awards.
     */
    private refuseSelf(req: express.Request, userPk: number) {
        const caller = (req as any).session.authorizedUser as AuthorizedUser;
        if (Number(caller?.pk) === userPk)
            throw new CustomValidationError(
                403,
                "You can't grant or revoke your own awards.",
            );
    }

    private managedAwards(raw: unknown, rootTeamPk: string): ManagedAward[] {
        return sortAwards(normalizeAwards(raw)).map((a) => ({
            id: a.id,
            ...publicAward(a),
            revocable: a.teamPk === rootTeamPk,
        }));
    }

    /**
     * Lists a team member's awards for a lead managing them. Requires the
     * `corp:membermgmt` bindle on the team (team owners and executives pass).
     *
     * @param teamId Team ID
     * @param userPk Member PK
     * @returns The member's awards
     */
    @Get("teams/{teamId}/members/{userPk}/awards")
    @Tags("Member Portfolio")
    @SuccessResponse(200)
    @Security("bindles", ["corp:membermgmt"])
    async getMemberAwards(
        @Request() req: express.Request,
        @Path() teamId: string,
        @Path() userPk: number,
    ): Promise<ManagedAward[]> {
        const { rootTeam, member } = await this.teamMember(req, teamId, userPk);
        return this.managedAwards(member.attributes?.awards, rootTeam.pk);
    }

    /**
     * Grants an award to a member of the team. Requires the
     * `corp:membermgmt` bindle on the team. Members can hide an award on
     * their page but can never add or edit one.
     *
     * @param teamId Team ID
     * @param userPk Member PK
     * @param body Title, optional reason, and date granted
     * @returns The member's awards after the grant
     */
    @Post("teams/{teamId}/members/{userPk}/awards")
    @Tags("Member Portfolio")
    @SuccessResponse(201)
    @Security("bindles", ["corp:membermgmt"])
    async grantMemberAward(
        @Request() req: express.Request,
        @Path() teamId: string,
        @Path() userPk: number,
        @Body() body: GrantAwardRequest,
    ): Promise<ManagedAward[]> {
        this.refuseSelf(req, userPk);
        const { rootTeam, member } = await this.teamMember(req, teamId, userPk);
        const existing = normalizeAwards(member.attributes?.awards);
        if (existing.length >= PORTFOLIO_MAX_AWARDS)
            throw new CustomValidationError(
                400,
                `A member can hold at most ${PORTFOLIO_MAX_AWARDS} awards.`,
            );

        const granter = (req as any).session.authorizedUser as AuthorizedUser;
        const award = makeAward(body, {
            teamPk: rootTeam.pk,
            grantedByPk: Number(granter.pk) || 0,
            now: new Date(),
        });
        const awards = [...existing, award];
        await this.authentikClient.updateUserAttributes(userPk, { awards });

        this.setStatus(201);
        return this.managedAwards(awards, rootTeam.pk);
    }

    /**
     * Revokes an award granted through this team. Requires the
     * `corp:membermgmt` bindle on the team.
     *
     * @param teamId Team ID
     * @param userPk Member PK
     * @param awardId Award ID
     * @returns The member's awards after the revoke
     */
    @Delete("teams/{teamId}/members/{userPk}/awards/{awardId}")
    @Tags("Member Portfolio")
    @SuccessResponse(200)
    @Security("bindles", ["corp:membermgmt"])
    async revokeMemberAward(
        @Request() req: express.Request,
        @Path() teamId: string,
        @Path() userPk: number,
        @Path() awardId: string,
    ): Promise<ManagedAward[]> {
        this.refuseSelf(req, userPk);
        const { rootTeam, member } = await this.teamMember(req, teamId, userPk);
        const existing = normalizeAwards(member.attributes?.awards);
        const award = existing.find((a) => a.id === awardId);
        if (!award) throw new CustomValidationError(404, "Award not found");
        if (award.teamPk !== rootTeam.pk)
            throw new CustomValidationError(
                403,
                "Only the team that granted this award can revoke it.",
            );

        const awards = existing.filter((a) => a.id !== awardId);

        /* Drop the id from the member's hidden list too, so it can't go
           stale. Only touched when it was there: a member who never set up a
           portfolio keeps no portfolio attribute. */
        const settings = normalizePortfolioSettings(
            member.attributes?.portfolio,
        );
        await this.authentikClient.updateUserAttributes(userPk, {
            awards,
            ...(settings.hiddenAwardIds.includes(awardId)
                ? {
                      portfolio: {
                          ...settings,
                          hiddenAwardIds: settings.hiddenAwardIds.filter(
                              (id) => id !== awardId,
                          ),
                      },
                  }
                : {}),
        });

        return this.managedAwards(awards, rootTeam.pk);
    }
}
