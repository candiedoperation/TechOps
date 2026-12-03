import { createHmac } from "crypto";

export interface WebhookEvent {
    id: string;
    type: string;
    occurredAt: string;
    data: Record<string, unknown>;
}

export type WebhookDeliveryStatus = "disabled" | "delivered";

const WEBHOOK_URL_ENV = "PEOPLEPORTAL_ATS_WEBHOOK_URL";
const WEBHOOK_SECRET_ENV = "PEOPLEPORTAL_ATS_WEBHOOK_SECRET";
const MIN_SECRET_LENGTH = 32;

export class WebhookClient {
    async send(event: WebhookEvent): Promise<WebhookDeliveryStatus> {
        const endpoint = process.env[WEBHOOK_URL_ENV]?.trim();
        const secret = process.env[WEBHOOK_SECRET_ENV];

        if (!endpoint && !secret) return "disabled";
        if (!endpoint || !secret) {
            throw new Error(
                `${WEBHOOK_URL_ENV} and ${WEBHOOK_SECRET_ENV} must be configured together`,
            );
        }
        if (secret.length < MIN_SECRET_LENGTH) {
            throw new Error(
                `${WEBHOOK_SECRET_ENV} must be at least ${MIN_SECRET_LENGTH} characters long`,
            );
        }

        const url = new URL(endpoint);
        const isLocalHttp =
            url.protocol === "http:" &&
            ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
        if (url.protocol !== "https:" && !isLocalHttp) {
            throw new Error("ATS webhook endpoint must use HTTPS");
        }

        const body = JSON.stringify(event);
        const timestamp = Math.floor(Date.now() / 1000).toString();
        const signature = createHmac("sha256", secret)
            .update(`${timestamp}.${body}`)
            .digest("hex");
        const response = await fetch(url, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-PeoplePortal-Event": event.type,
                "X-PeoplePortal-Delivery": event.id,
                "X-PeoplePortal-Signature": `t=${timestamp},v1=${signature}`,
            },
            body,
            signal: AbortSignal.timeout(10_000),
        });

        if (!response.ok) {
            throw new Error(`ATS webhook returned HTTP ${response.status}`);
        }
        return "delivered";
    }
}