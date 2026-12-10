import type { RequestHandler } from "express";

/** Keep API/OIDC traffic here, and send local UI navigation back to Vite. */
export function developmentUiRedirect(
    environment: string,
    webuiOrigin?: string,
): RequestHandler {
    const origin =
        environment === "development" && webuiOrigin
            ? new URL(webuiOrigin).origin
            : undefined;
    return (req, res, next) => {
        if (
            !origin ||
            (req.method !== "GET" && req.method !== "HEAD") ||
            req.path === "/api" ||
            req.path.startsWith("/api/") ||
            origin === `${req.protocol}://${req.get("host")}`
        ) {
            next();
            return;
        }
        // Concatenation keeps even a //path on the configured origin.
        res.redirect(302, origin + req.originalUrl);
    };
}
