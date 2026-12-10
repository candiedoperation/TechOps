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

import { AuthentikClient } from "../clients/AuthentikClient";
import {
    AuthentikClientError,
    AuthentikClientErrorType,
} from "../clients/AuthentikClient/models";
import { signAvatarUrl } from "./avatars";
import {
    PublicPortfolioResponse,
    buildPublicPortfolio,
    normalizePortfolioSettings,
} from "./portfolio";

/* Authentik caps usernames at 150 characters */
const MAX_USERNAME_LENGTH = 150;

export type PortfolioDirectory = Pick<
    AuthentikClient,
    "getUserInfoFromUsername" | "getTeamMembershipsForUsername"
>;

/**
 * Loads a member's public portfolio, or null for every reason it is not
 * shown: no such user, not an onboarded member, an ambiguous username, or
 * not opted in. Callers must treat all of those the same, so the page
 * cannot be used to learn who is in the club. A directory outage is thrown,
 * not reported as null.
 */
export async function loadPublicPortfolio(
    directory: PortfolioDirectory,
    username: string,
    now: Date = new Date(),
): Promise<PublicPortfolioResponse | null> {
    if (!username || username.length > MAX_USERNAME_LENGTH) return null;

    let user;
    try {
        user = await directory.getUserInfoFromUsername(username);
    } catch (e) {
        if (
            e instanceof AuthentikClientError &&
            (e.code === AuthentikClientErrorType.USER_NOT_FOUND ||
                e.code === AuthentikClientErrorType.MULTIPLE_RESULTS_RETURNED)
        )
            return null;
        throw e;
    }

    const settings = normalizePortfolioSettings(user.attributes?.portfolio);
    if (!settings.isPublic) return null;

    const { memberships } = await directory.getTeamMembershipsForUsername(
        user.username,
    );

    return buildPublicPortfolio({
        username: user.username,
        name: user.name,
        avatar: await signAvatarUrl(user.pk, user.attributes?.avatar),
        roles: user.attributes?.roles,
        memberships,
        roleHistory: user.attributes?.roleHistory,
        awards: user.attributes?.awards,
        settings,
        now,
    });
}
