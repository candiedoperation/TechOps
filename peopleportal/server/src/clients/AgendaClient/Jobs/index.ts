import { randomUUID } from "crypto";
import { Job, JobDefinition } from "agenda";
import { Types } from "mongoose";
import { DateTime } from "luxon";
import { EmailClient } from "../../EmailClient";
import { EmailSendRequest } from "../../EmailClient/models";
import { Event, IEvent } from "../../../models/Event";
import { EventRsvp, RsvpStatus } from "../../../models/EventRsvp";
import { DocumentJSON } from "../../../utils/types";
import { EventController } from "../../../controllers/EventController";
import { HydratedDocument } from "mongoose";
import { ENABLED_SHARED_RESOURCES } from "../../../config";
import { SlackClient } from "../../SlackClient";
import { DiscordClient } from "../../DiscordClient";
import {
    Application,
    IApplication,
    ApplicationStage,
} from "../../../models/Application";
import {
    BulkApplicationRecipientStatus,
    IBulkApplicationUpdateJob,
    BulkApplicationUpdateJob,
    BulkApplicationUpdateRecipient,
    BulkApplicationUpdateStatus,
} from "../../../models/BulkApplicationUpdate";
import { isValidApplicationStageTransition } from "../../../models/application-stage-transitions";
import {
    acquireApplicationStageUpdateLock,
    releaseApplicationStageUpdateLock,
} from "../../../models/application-stage-update-lock";
import { logger } from "../../../utils/logger";
import { WebhookClient } from "../../WebhookClient";

interface _JobData {
    jobName: string;
    jobPayload?: JobPayload;
    options?: {
        timezone?: string; // By default, Agenda uses UTC. Be sure to set this to "America/New_York".
        skipImmediate?: boolean;
        forkMode?: boolean;
        startDate?: string | Date;
        endDate?: string | Date;
        skipDays?: number[];
    };
}

export interface JobSchedulingData extends _JobData {
    runAt: Date | string; // runAt also accepts times as strings in English.
    // See Agenda docs for schedule function.
}

export interface RecurringJobSchedulingData extends _JobData {
    schedule: string;
}

// Helper functions
class JobHelperFunctions {
    public static async sendEventReminderEmail(
        event: HydratedDocument<IEvent> | DocumentJSON<IEvent>,
        emailClient: EmailClient,
        relativeTime: string,
    ) {
        const emails = await EventRsvp.distinct("email", {
            eventId: event._id,
            status: RsvpStatus.ACCEPT,
        }).exec();

        if (emails.length == 0) {
            return;
        }

        const inviteLink = EventController.generateEventInviteLink(event);
        const gCalendarLink = EventController.generateCalendarLink(event);

        await emailClient.send({
            to: process.env.PEOPLEPORTAL_SMTP_USER!,
            bcc: emails,
            subject: `App Dev Event Reminder - ${event.eventName}`,
            templateName: "EventReminder",
            templateVars: {
                relativeTime: relativeTime,
                eventName: event.eventName,
                eventDescription: event.eventDescription,
                startTime: event.startTime.toLocaleString("en-US", {
                    timeZone: "America/New_York",
                }),
                endTime: event.endTime.toLocaleString("en-US", {
                    timeZone: "America/New_York",
                }),
                location: event.location,
                inviteLink: inviteLink,
                googleCalendarLink: gCalendarLink,
            },
        });
    }

    public static async sendEventReminderSlack(
        event: HydratedDocument<IEvent> | DocumentJSON<IEvent>,
        relativeTime: string,
    ) {
        const slackClient = ENABLED_SHARED_RESOURCES.slackClient as SlackClient;
        const announcementsChannel = await slackClient.getChannelFromName(
            EventController.SLACK_EVENT_ANNOUNCEMENT_CHANNEL,
        );
        if (announcementsChannel === null) {
            return false;
        }

        if (relativeTime === "2 Hour") {
            relativeTime += "s";
        }
        const inviteLink = EventController.generateEventInviteLink(event);
        const message =
            `*Reminder*\n` +
            `${event.eventName} starts in ${relativeTime}.\n\n` +
            `RSVP here: ${inviteLink}`;

        return await slackClient.sendMessageInChannel(
            announcementsChannel.id!,
            message,
        );
    }

    public static async sendEventReminderDiscord(
        event: HydratedDocument<IEvent> | DocumentJSON<IEvent>,
        relativeTime: string,
    ) {
        const discordClient =
            ENABLED_SHARED_RESOURCES.discordClient as DiscordClient;
        const inviteLink = EventController.generateEventInviteLink(event);
        if (relativeTime === "2 Hour") {
            relativeTime += "s";
        }
        const message =
            `## Reminder\n` +
            `**${event.eventName}** starts in ${relativeTime}.\n\n` +
            `RSVP here: ${inviteLink}`;

        try {
            const announcementsChannel = await discordClient.getChannelFromName(
                EventController.DISCORD_EVENT_ANNOUNCEMENT_CHANNEL,
            );
            if (announcementsChannel === undefined) {
                return false;
            }
            await discordClient.sendMessageInChannel(
                announcementsChannel,
                message,
            );
            return true;
        } catch (error) {
            return false;
        }
    }
}

// Define job payloads

// Empty payload parent interface (for typing)
export interface JobPayload {}

export interface SendEmailJobPayload extends JobPayload {
    request: EmailSendRequest;
}

export interface SendEventRemindersPayload extends JobPayload {
    eventId: string;
}

export interface SendBulkApplicationUpdatesPayload extends JobPayload {
    jobId: string;
}

export async function recoverQueuedBulkApplicationUpdates(
    scheduleJob: (jobId: string) => Promise<void>,
): Promise<void> {
    const queuedJobs = await BulkApplicationUpdateJob.find({
        status: BulkApplicationUpdateStatus.QUEUED,
    })
        .select("_id")
        .exec();

    for (const queuedJob of queuedJobs) {
        const pendingRecipients =
            await BulkApplicationUpdateRecipient.countDocuments({
                jobId: queuedJob._id,
                status: BulkApplicationRecipientStatus.PENDING,
            }).exec();
        if (pendingRecipients === 0) continue;

        await scheduleJob(queuedJob._id.toString());
    }
}

export async function reconcileApplicationStageUpdateLocks(): Promise<void> {
    const applications = await Application.find({
        "stageUpdateLock.operationId": { $exists: true },
    })
        .select("_id stage stageUpdateLock")
        .exec();

    for (const application of applications) {
        const lock = application.stageUpdateLock;
        if (!lock) continue;

        if (
            (application.stage === ApplicationStage.HIRED ||
                application.stage === ApplicationStage.REJECTED) &&
            lock.targetStage === application.stage
        ) {
            await releaseApplicationStageUpdateLock(
                lock.operationId,
                application._id.toString(),
            );
            continue;
        }

        if (!Types.ObjectId.isValid(lock.operationId)) continue;

        const completedRecipient =
            await BulkApplicationUpdateRecipient.findOne({
                jobId: lock.operationId,
                applicationId: application._id.toString(),
                $or: [
                    {
                        status: {
                            $in: [
                                BulkApplicationRecipientStatus.SENT,
                                BulkApplicationRecipientStatus.UPDATED,
                            ],
                        },
                    },
                    {
                        status: BulkApplicationRecipientStatus.FAILED,
                        stageChangedAt: { $exists: false },
                    },
                ],
            })
                .select("_id")
                .exec();

        if (completedRecipient) {
            await releaseApplicationStageUpdateLock(
                lock.operationId,
                application._id.toString(),
            );
        }
    }
}

// Define Agenda jobs here
export const DefinedJobs: Record<
    string,
    {
        workerFunction: (argument: Job<any>) => Promise<void>;
        options?: Partial<
            Pick<
                JobDefinition,
                | "lockLimit"
                | "lockLifetime"
                | "concurrency"
                | "backoff"
                | "removeOnComplete"
                | "logging"
            >
        >;
    }
> = {
    sendEventRemindersDaily: {
        workerFunction: async (job: Job<JobPayload>) => {
            const emailClient = new EmailClient();

            const ny8AM = DateTime.now().setZone("America/New_York").set({
                hour: 8,
                minute: 0,
                second: 0,
                millisecond: 0,
            });

            const today8AM = ny8AM.toUTC().toJSDate();
            const oneDay = 1000 * 60 * 60 * 24; // Day in Milliseconds
            const tomorrow8AM = new Date(today8AM.getTime() + oneDay);
            const nextWeek8AM = new Date(today8AM.getTime() + oneDay * 7);

            const tomorrowEvents = await Event.find({
                startTime: {
                    $gte: tomorrow8AM,
                    $lt: new Date(tomorrow8AM.getTime() + oneDay),
                },
            })
                .lean()
                .exec();

            const nextWeekEvents = await Event.find({
                startTime: {
                    $gte: nextWeek8AM,
                    $lt: new Date(nextWeek8AM.getTime() + oneDay),
                },
            })
                .lean()
                .exec();

            const totalEvents = [...tomorrowEvents, ...nextWeekEvents];
            for (const event of totalEvents) {
                const relTime =
                    event.startTime < nextWeek8AM ? "1 Day" : "1 Week";

                if (event.marketingChannels.includes("email")) {
                    try {
                        await JobHelperFunctions.sendEventReminderEmail(
                            event,
                            emailClient,
                            relTime,
                        );
                    } catch (error) {
                        console.error(
                            `Failed to send email reminders for event ${event._id}:`,
                            error,
                        );
                    }
                }

                if (event.marketingChannels?.includes("slack")) {
                    const success =
                        await JobHelperFunctions.sendEventReminderSlack(
                            event,
                            relTime,
                        );
                    if (!success) {
                        console.error(
                            "Failed to send Slack reminders for event:",
                            event._id,
                        );
                    }
                }

                if (event.marketingChannels?.includes("discord")) {
                    const success =
                        await JobHelperFunctions.sendEventReminderDiscord(
                            event,
                            relTime,
                        );
                    if (!success) {
                        console.error(
                            "Failed to send Discord reminders for event:",
                            event._id,
                        );
                    }
                }
            }
        },
    },

    sendEventReminders: {
        workerFunction: async (job: Job<SendEventRemindersPayload>) => {
            const event = await Event.findOne({ _id: job.attrs.data.eventId })
                .lean()
                .exec();
            if (event == null) {
                console.error(
                    `[sendEventReminders Job] - Event ${job.attrs.data.eventId} not found.`,
                );
                return;
            }

            try {
                if (event.marketingChannels?.includes("email")) {
                    const emailClient = new EmailClient();
                    await JobHelperFunctions.sendEventReminderEmail(
                        event,
                        emailClient,
                        "2 Hour",
                    );
                }

                if (event.marketingChannels?.includes("slack")) {
                    const success =
                        await JobHelperFunctions.sendEventReminderSlack(
                            event,
                            "2 Hour",
                        );
                    if (!success) {
                        console.error(
                            "Failed to send Slack reminders for event:",
                            event._id,
                        );
                    }
                }

                if (event.marketingChannels?.includes("discord")) {
                    const success =
                        await JobHelperFunctions.sendEventReminderDiscord(
                            event,
                            "2 Hour",
                        );
                    if (!success) {
                        console.error(
                            "Failed to send Discord reminders for event:",
                            event._id,
                        );
                    }
                }
            } catch (error) {
                console.error(
                    `Failed to send reminders for event ${event._id} due to error:`,
                    error,
                );
                job.fail(error?.toString() ?? event._id.toString());
            }
        },
        options: {
            removeOnComplete: true, // Frees space by removing job from MongoDB on completion
        },
    },

    sendBulkApplicationUpdates: {
        workerFunction: async (
            job: Job<SendBulkApplicationUpdatesPayload>,
        ) => {
            const bulkJob = await BulkApplicationUpdateJob.findById(
                job.attrs.data.jobId,
            ).exec();
            if (!bulkJob) {
                throw new Error(
                    `Bulk application update job ${job.attrs.data.jobId} was not found`,
                );
            }

            bulkJob.status = BulkApplicationUpdateStatus.PROCESSING;
            await bulkJob.save();

            const recipients = await BulkApplicationUpdateRecipient.find({
                jobId: bulkJob._id,
                status: {
                    $in: [
                        BulkApplicationRecipientStatus.PENDING,
                        BulkApplicationRecipientStatus.PROCESSING,
                    ],
                },
            })
                .sort({ createdAt: 1 })
                .exec();
            const emailClient = new EmailClient();

            for (const recipient of recipients) {
                const interruptedEmailAttempt =
                    recipient.status ===
                        BulkApplicationRecipientStatus.PROCESSING &&
                    Boolean(recipient.emailAttemptStartedAt);
                let application: IApplication | null = null;
                recipient.status = BulkApplicationRecipientStatus.PROCESSING;
                recipient.attempts += 1;
                recipient.error = undefined;
                recipient.failurePhase = undefined;
                await recipient.save();

                try {
                    if (interruptedEmailAttempt) {
                        recipient.status =
                            BulkApplicationRecipientStatus.FAILED;
                        recipient.failurePhase = "email";
                        recipient.error =
                            "Email delivery is uncertain because processing stopped during the send attempt. An explicit retry may send a duplicate.";
                        await recipient.save();
                        if (!recipient.stageChangedAt) {
                            await releaseApplicationStageUpdateLockSafely(
                                bulkJob._id.toString(),
                                recipient.applicationId,
                            );
                        }
                        continue;
                    }

                    application = await Application.findOne({
                        _id: recipient.applicationId,
                        teamPk: bulkJob.teamPk,
                    }).exec();
                    if (!application) {
                        throw new Error(
                            "Application no longer exists in this team",
                        );
                    }

                    const existingBulkTransition =
                        application.stageHistory.find(
                            (entry) =>
                                entry.bulkJobId === bulkJob._id.toString(),
                        );
                    const expectedLockStage =
                        recipient.stageChangedAt || existingBulkTransition
                            ? recipient.targetStage
                            : recipient.previousStage;
                    if (!expectedLockStage) {
                        throw new Error(
                            "Application stage cannot be reserved for this batch",
                        );
                    }

                    if (
                        application.stageUpdateLock?.operationId !==
                        bulkJob._id.toString()
                    ) {
                        if (application.stageUpdateLock?.operationId) {
                            throw new Error(
                                "Application is reserved by another stage update",
                            );
                        }
                        const lockAcquired =
                            await acquireApplicationStageUpdateLock(
                                recipient.applicationId,
                                bulkJob.teamPk,
                                expectedLockStage,
                                bulkJob._id.toString(),
                                recipient.targetStage,
                            );
                        if (!lockAcquired) {
                            throw new Error(
                                "Application stage changed or another stage update is in progress",
                            );
                        }
                    }

                    if (!recipient.stageChangedAt) {
                        if (
                            application.stage === recipient.targetStage &&
                            existingBulkTransition
                        ) {
                            recipient.stageChangedAt =
                                existingBulkTransition.changedAt;
                        } else {
                            if (
                                !recipient.previousStage ||
                                application.stage !==
                                    recipient.previousStage ||
                                !isValidApplicationStageTransition(
                                    application.stage,
                                    recipient.targetStage,
                                )
                            ) {
                                throw new Error(
                                    "Application stage changed after this batch was submitted",
                                );
                            }

                            const changedAt = new Date();
                            application.stage = recipient.targetStage;
                            application.stageHistory.push({
                                stage: recipient.targetStage,
                                changedAt,
                                changedBy: `${bulkJob.requestedByName} (${bulkJob.requestedByUsername})`,
                                bulkJobId: bulkJob._id.toString(),
                            });
                            await application.save();
                            recipient.stageChangedAt = changedAt;
                        }
                        await recipient.save();
                    }

                    if (
                        recipient.targetStage ===
                        ApplicationStage.POTENTIAL_HIRE
                    ) {
                        recipient.status = BulkApplicationRecipientStatus.UPDATED;
                        recipient.failurePhase = undefined;
                        recipient.error = undefined;
                        await recipient.save();
                        await releaseApplicationStageUpdateLockSafely(
                            bulkJob._id.toString(),
                            recipient.applicationId,
                        );
                        continue;
                    }

                    const applicantEmail = recipient.email;
                    if (!applicantEmail || !recipient.applicantName) {
                        throw new Error(
                            "Applicant contact information is unavailable",
                        );
                    }

                    recipient.emailAttemptStartedAt = new Date();
                    recipient.emailSubmissionStatus = undefined;
                    recipient.smtpMessageId = undefined;
                    await recipient.save();

                    let sendResult: Awaited<
                        ReturnType<EmailClient["send"]>
                    >;
                    if (recipient.targetStage === ApplicationStage.INTERVIEW) {
                        sendResult = await emailClient.send({
                            to: applicantEmail,
                            cc: [bulkJob.requestedByEmail],
                            replyTo: [bulkJob.requestedByEmail],
                            subject: `Next Steps: ${bulkJob.teamName} Interview`,
                            templateName: "RecruitInterviewRequest",
                            templateVars: {
                                applicantName: recipient.applicantName,
                                interviewerName: bulkJob.requestedByName,
                                teamName: bulkJob.teamName,
                                interviewLink: bulkJob.interviewLink,
                                interviewGuidelines:
                                    bulkJob.interviewGuidelines,
                            },
                        });
                    } else if (
                        recipient.targetStage === ApplicationStage.REJECTED
                    ) {
                        sendResult = await emailClient.send({
                            to: applicantEmail,
                            cc: [bulkJob.requestedByEmail],
                            replyTo: [bulkJob.requestedByEmail],
                            subject: `Update on ${bulkJob.teamName}`,
                            templateName: "RecruitApplicationDeclined",
                            templateVars: {
                                applicantName: recipient.applicantName,
                                teamName: bulkJob.teamName,
                            },
                        });
                    } else {
                        throw new Error(
                            `No bulk email template is available for ${recipient.targetStage}`,
                        );
                    }

                    if ("intercepted" in sendResult) {
                        recipient.emailSubmissionStatus = "intercepted";
                    } else {
                        const applicantAccepted =
                            sendResult.accepted.some((address: unknown) => {
                                const acceptedAddress =
                                    typeof address === "string"
                                        ? address
                                        : address &&
                                            typeof address === "object" &&
                                            "address" in address &&
                                            typeof address.address === "string"
                                          ? address.address
                                          : undefined;
                                return (
                                    acceptedAddress?.toLowerCase() ===
                                    applicantEmail.toLowerCase()
                                );
                            });
                        if (!applicantAccepted) {
                            throw new Error(
                                "SMTP server did not accept the applicant recipient",
                            );
                        }
                        recipient.emailSubmissionStatus = "accepted";
                        recipient.smtpMessageId = sendResult.messageId;
                    }

                    recipient.status = BulkApplicationRecipientStatus.SENT;
                    recipient.failurePhase = undefined;
                    recipient.error = undefined;
                    recipient.sentAt = new Date();
                    await recipient.save();
                    await releaseApplicationStageUpdateLockSafely(
                        bulkJob._id.toString(),
                        recipient.applicationId,
                    );
                } catch (error: unknown) {
                    recipient.status = BulkApplicationRecipientStatus.FAILED;
                    recipient.failurePhase =
                        recipient.stageChangedAt &&
                        recipient.targetStage !==
                            ApplicationStage.POTENTIAL_HIRE
                            ? "email"
                            : "stage";
                    recipient.error =
                        error instanceof Error
                            ? error.message
                            : "Unknown recipient processing error";
                    recipient.emailSubmissionStatus =
                        recipient.failurePhase === "email" &&
                        recipient.emailAttemptStartedAt
                            ? "failed"
                            : undefined;
                    await recipient.save();
                    if (!recipient.stageChangedAt) {
                        await releaseApplicationStageUpdateLockSafely(
                            bulkJob._id.toString(),
                            recipient.applicationId,
                        );
                    }
                }
            }

            const remainingRecipients =
                await BulkApplicationUpdateRecipient.countDocuments({
                    jobId: bulkJob._id,
                    status: {
                        $in: [
                            BulkApplicationRecipientStatus.PENDING,
                            BulkApplicationRecipientStatus.PROCESSING,
                        ],
                    },
                }).exec();
            const unsuccessfulRecipients =
                await BulkApplicationUpdateRecipient.countDocuments({
                    jobId: bulkJob._id,
                    status: {
                        $in: [
                            BulkApplicationRecipientStatus.FAILED,
                            BulkApplicationRecipientStatus.VALIDATION_FAILED,
                        ],
                    },
                }).exec();

            bulkJob.status = remainingRecipients
                ? BulkApplicationUpdateStatus.QUEUED
                : unsuccessfulRecipients
                  ? BulkApplicationUpdateStatus.COMPLETED_WITH_ERRORS
                  : BulkApplicationUpdateStatus.COMPLETED;
            await bulkJob.save();

            if (!remainingRecipients) {
                await sendBulkApplicationUpdateWebhook(bulkJob);
            }
        },
        options: {
            concurrency: 1,
            removeOnComplete: true,
        },
    },
};

async function sendBulkApplicationUpdateWebhook(
    bulkJob: IBulkApplicationUpdateJob,
): Promise<void> {
    if (
        bulkJob.webhookDeliveryStatus !== "pending" ||
        ![
            BulkApplicationUpdateStatus.COMPLETED,
            BulkApplicationUpdateStatus.COMPLETED_WITH_ERRORS,
        ].includes(bulkJob.status)
    ) {
        return;
    }

    bulkJob.webhookDeliveryEventId ??= randomUUID();
    await bulkJob.save();

    const recipients = await BulkApplicationUpdateRecipient.find({
        jobId: bulkJob._id,
    })
        .sort({ createdAt: 1 })
        .lean()
        .exec();
    const event = {
        id: bulkJob.webhookDeliveryEventId,
        type: "ats.application-stage-batch.completed",
        occurredAt: new Date().toISOString(),
        data: {
            outcomeMeaning: "smtp_submission",
            jobId: bulkJob._id.toString(),
            targetStage: bulkJob.targetStage,
            status: bulkJob.status,
            recipients: recipients.map((recipient) => ({
                applicationId: recipient.applicationId,
                applicantName: recipient.applicantName,
                email: recipient.email,
                targetStage: recipient.targetStage,
                submissionStatus:
                    recipient.emailSubmissionStatus ??
                    (recipient.status === BulkApplicationRecipientStatus.SENT
                        ? "accepted"
                        : recipient.failurePhase === "email" &&
                            recipient.emailAttemptStartedAt
                          ? "failed"
                          : recipient.targetStage ===
                              ApplicationStage.POTENTIAL_HIRE
                            ? "not_applicable"
                            : "not_attempted"),
                smtpMessageId: recipient.smtpMessageId,
                attempts: recipient.attempts,
                attemptedAt: recipient.emailAttemptStartedAt,
                submittedAt: recipient.sentAt,
                error:
                    recipient.failurePhase === "email"
                        ? recipient.error
                        : undefined,
            })),
        },
    };

    try {
        bulkJob.webhookDeliveryStatus = await new WebhookClient().send(event);
        bulkJob.webhookDeliveredAt =
            bulkJob.webhookDeliveryStatus === "delivered"
                ? new Date()
                : undefined;
        bulkJob.webhookDeliveryError = undefined;
    } catch (error: unknown) {
        bulkJob.webhookDeliveryStatus = "failed";
        bulkJob.webhookDeliveryError =
            error instanceof Error
                ? error.message
                : "Unknown webhook delivery error";
        logger.error(
            { err: error, jobId: bulkJob._id.toString() },
            "Failed to deliver ATS batch webhook",
        );
    }
    await bulkJob.save();
}

// Define any static, repeating jobs here
export const RecurringJobs: RecurringJobSchedulingData[] = [
    {
        jobName: "sendEventRemindersDaily",
        schedule: "0 8 * * *", // 8 AM daily
        options: {
            timezone: "America/New_York",
        },
    },
];

async function releaseApplicationStageUpdateLockSafely(
    operationId: string,
    applicationId: string,
): Promise<void> {
    try {
        await releaseApplicationStageUpdateLock(operationId, applicationId);
    } catch (error: unknown) {
        logger.error(
            { err: error, applicationId, operationId },
            "Failed to release completed application stage update lock; reconciliation will retry",
        );
    }
}
