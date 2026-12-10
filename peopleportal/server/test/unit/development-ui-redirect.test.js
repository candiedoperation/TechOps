const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const request = require("supertest");
const {
    developmentUiRedirect,
} = require("../../dist/utils/development-ui-redirect");

function app(environment = "development", origin = "http://localhost:5173") {
    const server = express();
    server.use(developmentUiRedirect(environment, origin));
    server.use((_req, res) => res.status(418).send("passed through"));
    return server;
}

test("development navigation returns to Vite with path and query intact", async () => {
    for (const path of [
        "/",
        "/welcome?step=2",
        "/onboard/token",
        "//example.com/path",
    ]) {
        const response = await request(app()).get(path).expect(302);
        assert.equal(response.headers.location, "http://localhost:5173" + path);
    }
});

test("API, OIDC callbacks and writes never redirect to the frontend", async () => {
    for (const path of [
        "/api",
        "/api/auth/redirect?code=fixture",
        "/api/unknown",
    ]) {
        await request(app()).get(path).expect(418);
    }
    await request(app()).post("/welcome").expect(418);
});

test("production, absent config and same-origin config preserve bundled UI", async () => {
    await request(app("production")).get("/welcome").expect(418);
    await request(app("development", "")).get("/welcome").expect(418);
    await request(app())
        .get("/welcome")
        .set("Host", "localhost:5173")
        .expect(418);
});
