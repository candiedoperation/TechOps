/** Runs Nx with a local development environment without copying credentials. */
import { createRequire } from "node:module";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(
    resolve(root, "peopleportal/server/package.json"),
);
if (process.env.NODE_ENV && process.env.NODE_ENV !== "development")
    throw new Error("This launcher only runs in development.");
process.env.NODE_ENV = "development";
const envFile =
    process.env.PEOPLEPORTAL_DEV_ENV_FILE ||
    resolve(root, "peopleportal/server/.env.development");
if (!existsSync(envFile))
    throw new Error(
        "Set PEOPLEPORTAL_DEV_ENV_FILE to your local development environment file.",
    );
require("dotenv").config({ path: envFile, quiet: true });
const local = new Set([
    "localhost",
    "127.0.0.1",
    "[::1]",
    "host.docker.internal",
]);
for (const key of [
    "PEOPLEPORTAL_BASE_URL",
    "PEOPLEPORTAL_AUTHENTIK_ENDPOINT",
    "PEOPLEPORTAL_MONGO_URL",
    "PEOPLEPORTAL_OIDC_DSCVURL",
]) {
    const value = process.env[key];
    if (!value || !local.has(new URL(value).hostname))
        throw new Error(`${key} must point to a local development service.`);
}
process.env.PEOPLEPORTAL_WEBUI_ORIGIN = "http://localhost:5173";
// This local test launcher never sends email or uses a real Slack bot.
process.env.PEOPLEPORTAL_EMAIL_CONREROUTE = "1";
process.env.PEOPLEPORTAL_SLACK_BOT_TOKEN = "xoxb-local-onboarding-disabled";
const args = process.argv.slice(2);
if (!args.length)
    throw new Error(
        "Pass an Nx command, for example: run pplserver:seed-onboarding",
    );
const child = spawn("npm", ["exec", "--", "node", ".nx/nxw.js", ...args], {
    cwd: root,
    env: process.env,
    stdio: "inherit",
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
    process.on(signal, () => child.kill(signal));
child.on("error", () => {
    console.error("Could not start Nx.");
    process.exitCode = 1;
});
child.on("exit", (code) => {
    process.exitCode = code ?? 1;
});
