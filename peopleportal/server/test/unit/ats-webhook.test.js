const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const test = require("node:test");

const { WebhookClient } = require("../../dist/clients/WebhookClient/index.js");

const URL_ENV = "PEOPLEPORTAL_ATS_WEBHOOK_URL";
const SECRET_ENV = "PEOPLEPORTAL_ATS_WEBHOOK_SECRET";
const originalUrl = process.env[URL_ENV];
const originalSecret = process.env[SECRET_ENV];

test.afterEach(() => {
  if (originalUrl === undefined) delete process.env[URL_ENV];
  else process.env[URL_ENV] = originalUrl;
  if (originalSecret === undefined) delete process.env[SECRET_ENV];
  else process.env[SECRET_ENV] = originalSecret;
});

test("webhook delivery signs the exact event body and includes its event type", async () => {
  const secret = "a".repeat(32);
  process.env[URL_ENV] = "http://localhost:9000/ats";
  process.env[SECRET_ENV] = secret;
  let delivered;
  const originalFetch = global.fetch;
  global.fetch = async (url, options) => {
    delivered = { url: String(url), options };
    return new Response(null, { status: 204 });
  };

  try {
    const event = {
      id: "batch-123",
      type: "ats.application-stage-batch.completed",
      occurredAt: "2026-11-16T00:00:00.000Z",
      data: { teamId: "team-a", results: [] },
    };
    assert.equal(await new WebhookClient().send(event), "delivered");
    assert.equal(delivered.url, process.env[URL_ENV]);
    assert.equal(
      delivered.options.headers["X-PeoplePortal-Event"],
      event.type
    );
    assert.equal(
      delivered.options.headers["X-PeoplePortal-Delivery"],
      event.id
    );
    const [timestamp, signature] = delivered.options.headers[
      "X-PeoplePortal-Signature"
    ]
      .split(",")
      .map((part) => part.split("=")[1]);
    const expected = createHmac("sha256", secret)
      .update(`${timestamp}.${delivered.options.body}`)
      .digest("hex");
    assert.equal(signature, expected);
    assert.deepEqual(JSON.parse(delivered.options.body), event);
  } finally {
    global.fetch = originalFetch;
  }
});

test("webhook delivery is disabled when no endpoint is configured", async () => {
  delete process.env[URL_ENV];
  delete process.env[SECRET_ENV];
  assert.equal(
    await new WebhookClient().send({ id: "batch", type: "event", data: {} }),
    "disabled"
  );
});

test("webhook endpoint and secret must be configured together", async () => {
  process.env[URL_ENV] = "https://hooks.example.invalid/ats";
  delete process.env[SECRET_ENV];
  await assert.rejects(
    new WebhookClient().send({ id: "batch", type: "event", data: {} }),
    /must be configured together/
  );
});

test("webhook delivery rejects non-local insecure endpoints", async () => {
  process.env[URL_ENV] = "http://hooks.example.invalid/ats";
  process.env[SECRET_ENV] = "a".repeat(32);
  await assert.rejects(
    new WebhookClient().send({ id: "batch", type: "event", data: {} }),
    /must use HTTPS/
  );
});