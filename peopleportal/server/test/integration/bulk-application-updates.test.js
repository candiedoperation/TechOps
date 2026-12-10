const assert = require("node:assert/strict");
const test = require("node:test");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");

const { Applicant } = require("../../dist/models/Applicant.js");
const {
  Application,
  ApplicationStage,
} = require("../../dist/models/Application.js");
const {
  BulkApplicationRecipientStatus,
  BulkApplicationUpdateJob,
  BulkApplicationUpdateRecipient,
  BulkApplicationUpdateStatus,
} = require("../../dist/models/BulkApplicationUpdate.js");
const { ATSController } = require("../../dist/controllers/ATSController.js");
const { agendaClient } = require("../../dist/clients/AgendaClient/index.js");
const { EmailClient } = require("../../dist/clients/EmailClient/index.js");
const { WebhookClient } = require("../../dist/clients/WebhookClient/index.js");
const {
  DefinedJobs,
  reconcileApplicationStageUpdateLocks,
  recoverQueuedBulkApplicationUpdates,
} = require("../../dist/clients/AgendaClient/Jobs/index.js");
const stageUpdateLocks = require("../../dist/models/application-stage-update-lock.js");

const TEAM_PK = "team-webdev-fa26";
let mongo;
let applicantCounter = 0;
let originalScheduleJobOnce;
let originalEmailSend;
let originalWebhookSend;
let scheduledJobs;

test.before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri("people-portal-test"));
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

test.beforeEach(async () => {
  await Promise.all([
    Applicant.deleteMany({}),
    Application.deleteMany({}),
    BulkApplicationUpdateJob.deleteMany({}),
    BulkApplicationUpdateRecipient.deleteMany({}),
  ]);
  scheduledJobs = [];
  originalScheduleJobOnce = agendaClient.scheduleJobOnce;
  agendaClient.scheduleJobOnce = async (data) => scheduledJobs.push(data);
  originalEmailSend = EmailClient.prototype.send;
  originalWebhookSend = WebhookClient.prototype.send;
});

test.afterEach(() => {
  agendaClient.scheduleJobOnce = originalScheduleJobOnce;
  EmailClient.prototype.send = originalEmailSend;
  WebhookClient.prototype.send = originalWebhookSend;
});

function acceptedEmailResult(request) {
  return {
    accepted: [request.to],
    rejected: [],
    messageId: "smtp-message-1",
  };
}

const recruiterRequest = () => ({
  session: {
    authorizedUser: {
      pk: 7001,
      sub: "sub-7001",
      username: "recruiter",
      email: "recruiter@example.invalid",
      name: "Recruiter",
      is_superuser: true,
      groups: [],
      attributes: {},
    },
  },
});

function controllerWithTeam() {
  const controller = new ATSController();
  controller.authentikClient = {
    getGroupInfo: async () => ({
      pk: TEAM_PK,
      name: "webdev-fa26",
      attributes: {
        friendlyName: "Web Dev",
        peoplePortalCreation: true,
        flaggedForDeletion: false,
      },
      users: [],
      subteams: [],
    }),
  };
  return controller;
}

async function seedApplication(stage = ApplicationStage.APPLIED) {
  applicantCounter += 1;
  const applicant = await Applicant.create({
    email: `applicant-${applicantCounter}@example.invalid`,
    fullName: `Applicant ${applicantCounter}`,
    profile: new Map(),
  });
  const application = await Application.create({
    applicantId: applicant._id,
    teamPk: TEAM_PK,
    rolePreferences: [
      { role: "Software Engineer", subteamPk: "subteam-webdev-frontend" },
    ],
    stage,
    responses: {},
    stars: 0,
  });
  return { applicant, application };
}

function interviewPayload(applicationIds) {
  return {
    applicationIds,
    stage: ApplicationStage.INTERVIEW,
    interviewLink: "https://example.invalid/interview",
    interviewGuidelines: "Please prepare to discuss your recent work and interests.",
  };
}

test("queues eligible applicants and persists per-recipient validation failures", async () => {
  const { application: eligible } = await seedApplication();
  const { application: terminal } = await seedApplication(
    ApplicationStage.REJECTED,
  );
  const controller = controllerWithTeam();

  const result = await controller.createBulkApplicationUpdate(
    recruiterRequest(),
    TEAM_PK,
    interviewPayload([
      String(eligible._id),
      String(terminal._id),
      "not-an-object-id",
    ]),
  );

  assert.equal(result.queued, true);
  assert.equal(result.queuedRecipients, 1);
  assert.equal(result.validationFailedRecipients, 2);
  assert.equal(scheduledJobs.length, 1);

  const recipients = await BulkApplicationUpdateRecipient.find({
    jobId: result.jobId,
  }).sort({ applicationId: 1 });
  assert.equal(
    recipients.filter(
      (recipient) =>
        recipient.status === BulkApplicationRecipientStatus.PENDING,
    ).length,
    1,
  );
  assert.equal(
    recipients.filter(
      (recipient) =>
        recipient.status ===
        BulkApplicationRecipientStatus.VALIDATION_FAILED,
    ).length,
    2,
  );

  const [details, summaries] = await Promise.all([
    controller.getBulkApplicationUpdate(
      recruiterRequest(),
      TEAM_PK,
      result.jobId,
    ),
    controller.getBulkApplicationUpdates(recruiterRequest(), TEAM_PK),
  ]);
  assert.equal(details.recipients.length, 3);
  assert.equal(
    summaries.find((summary) => summary.jobId === result.jobId).counts.total,
    3,
  );
});

test("reserves queued applications against conflicting single and bulk updates", async () => {
  const { application } = await seedApplication();
  const controller = controllerWithTeam();

  const queued = await controller.createBulkApplicationUpdate(
    recruiterRequest(),
    TEAM_PK,
    interviewPayload([String(application._id)]),
  );
  assert.equal(queued.queued, true);

  const reservedApplication = await Application.findById(application._id);
  assert.equal(
    reservedApplication.stageUpdateLock.operationId,
    queued.jobId,
  );

  const singleUpdate = await controller.updateApplicationStage(
    recruiterRequest(),
    TEAM_PK,
    String(application._id),
    { stage: ApplicationStage.REJECTED },
  );
  assert.equal(singleUpdate.error, "UpdateInProgress");

  const overlappingBatch = await controller.createBulkApplicationUpdate(
    recruiterRequest(),
    TEAM_PK,
    {
      applicationIds: [String(application._id)],
      stage: ApplicationStage.REJECTED,
    },
  );
  assert.equal(overlappingBatch.queuedRecipients, 0);
  assert.equal(overlappingBatch.validationFailedRecipients, 1);
  assert.equal(scheduledJobs.length, 1);

  const [card] = await controller.getTeamApplications(TEAM_PK);
  assert.equal(card.stageUpdatePending, true);
});

test("worker changes stage, sends the configured template, and persists success", async () => {
  const { applicant, application } = await seedApplication();
  const controller = controllerWithTeam();
  const created = await controller.createBulkApplicationUpdate(
    recruiterRequest(),
    TEAM_PK,
    interviewPayload([String(application._id)]),
  );
  const sent = [];
  let batchWebhook;
  EmailClient.prototype.send = async (request) => {
    sent.push(request);
    return acceptedEmailResult(request);
  };
  WebhookClient.prototype.send = async (event) => {
    batchWebhook = event;
    return "delivered";
  };

  await DefinedJobs.sendBulkApplicationUpdates.workerFunction({
    attrs: { data: { jobId: created.jobId } },
  });

  const updatedApplication = await Application.findById(application._id);
  const recipient = await BulkApplicationUpdateRecipient.findOne({
    jobId: created.jobId,
    applicationId: String(application._id),
  });
  const job = await BulkApplicationUpdateJob.findById(created.jobId);

  assert.equal(updatedApplication.stage, ApplicationStage.INTERVIEW);
  assert.equal(
    updatedApplication.stageHistory.at(-1).bulkJobId,
    created.jobId,
  );
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, applicant.email);
  assert.equal(sent[0].templateName, "RecruitInterviewRequest");
  assert.equal(recipient.status, BulkApplicationRecipientStatus.SENT);
  assert.equal(recipient.emailSubmissionStatus, "accepted");
  assert.equal(recipient.smtpMessageId, "smtp-message-1");
  assert.ok(recipient.sentAt);
  assert.equal(job.status, "completed");
  assert.equal(job.webhookDeliveryStatus, "delivered");
  assert.equal(batchWebhook.type, "ats.application-stage-batch.completed");
  assert.equal(batchWebhook.data.outcomeMeaning, "smtp_submission");
  assert.equal(batchWebhook.data.recipients[0].submissionStatus, "accepted");
  assert.equal(batchWebhook.data.recipients[0].email, applicant.email);
  const details = await controller.getBulkApplicationUpdate(
    recruiterRequest(),
    TEAM_PK,
    created.jobId,
  );
  assert.equal(details.webhookDeliveryStatus, "delivered");
  assert.equal(
    details.recipients[0].emailSubmissionStatus,
    "accepted",
  );
  assert.equal(updatedApplication.stageUpdateLock?.operationId, undefined);
  assert.equal(
    (await controller.getTeamApplications(TEAM_PK))[0].stageUpdatePending,
    false,
  );
});

test("a lock-release failure does not overwrite a successful email outcome", async () => {
  const { application } = await seedApplication();
  const controller = controllerWithTeam();
  const created = await controller.createBulkApplicationUpdate(
    recruiterRequest(),
    TEAM_PK,
    {
      applicationIds: [String(application._id)],
      stage: ApplicationStage.REJECTED,
    },
  );
  const originalRelease =
    stageUpdateLocks.releaseApplicationStageUpdateLock;
  stageUpdateLocks.releaseApplicationStageUpdateLock = async () => {
    throw new Error("Mongo temporarily unavailable");
  };
  EmailClient.prototype.send = async (request) =>
    acceptedEmailResult(request);

  try {
    await DefinedJobs.sendBulkApplicationUpdates.workerFunction({
      attrs: { data: { jobId: created.jobId } },
    });
  } finally {
    stageUpdateLocks.releaseApplicationStageUpdateLock = originalRelease;
  }

  const recipient = await BulkApplicationUpdateRecipient.findOne({
    jobId: created.jobId,
    applicationId: String(application._id),
  });
  assert.equal(recipient.status, BulkApplicationRecipientStatus.SENT);
  assert.ok(recipient.sentAt);
  assert.equal(
    (await Application.findById(application._id)).stageUpdateLock.operationId,
    created.jobId,
  );

  await reconcileApplicationStageUpdateLocks();
  const reconciledApplication = await Application.findById(application._id);
  assert.equal(reconciledApplication.stage, ApplicationStage.REJECTED);
  assert.equal(reconciledApplication.stageUpdateLock?.operationId, undefined);
});

test("SMTP recipient rejection is reported as a failed submission", async () => {
  const { application } = await seedApplication();
  const controller = controllerWithTeam();
  const created = await controller.createBulkApplicationUpdate(
    recruiterRequest(),
    TEAM_PK,
    {
      applicationIds: [String(application._id)],
      stage: ApplicationStage.REJECTED,
    },
  );
  let batchWebhook;
  EmailClient.prototype.send = async (request) => ({
    accepted: [],
    rejected: [request.to],
    messageId: "smtp-message-rejected",
  });
  WebhookClient.prototype.send = async (event) => {
    batchWebhook = event;
    return "delivered";
  };

  await DefinedJobs.sendBulkApplicationUpdates.workerFunction({
    attrs: { data: { jobId: created.jobId } },
  });

  const recipient = await BulkApplicationUpdateRecipient.findOne({
    jobId: created.jobId,
  });
  assert.equal(recipient.status, BulkApplicationRecipientStatus.FAILED);
  assert.equal(recipient.failurePhase, "email");
  assert.equal(recipient.emailSubmissionStatus, "failed");
  assert.equal(
    batchWebhook.data.recipients[0].submissionStatus,
    "failed",
  );
});

test("webhook delivery failure is recorded without retrying submitted email", async () => {
  const { application } = await seedApplication();
  const created = await controllerWithTeam().createBulkApplicationUpdate(
    recruiterRequest(),
    TEAM_PK,
    {
      applicationIds: [String(application._id)],
      stage: ApplicationStage.REJECTED,
    },
  );
  let emailSendAttempts = 0;
  let webhookAttempts = 0;
  EmailClient.prototype.send = async (request) => {
    emailSendAttempts += 1;
    return acceptedEmailResult(request);
  };
  WebhookClient.prototype.send = async () => {
    webhookAttempts += 1;
    throw new Error("Webhook unavailable");
  };

  await DefinedJobs.sendBulkApplicationUpdates.workerFunction({
    attrs: { data: { jobId: created.jobId } },
  });
  await DefinedJobs.sendBulkApplicationUpdates.workerFunction({
    attrs: { data: { jobId: created.jobId } },
  });

  const job = await BulkApplicationUpdateJob.findById(created.jobId);
  assert.equal(job.status, BulkApplicationUpdateStatus.COMPLETED);
  assert.equal(job.webhookDeliveryStatus, "failed");
  assert.match(job.webhookDeliveryError, /Webhook unavailable/);
  assert.equal(emailSendAttempts, 1);
  assert.equal(webhookAttempts, 1);
});

test("recovery requeues only persisted queued batches with pending recipients", async () => {
  const { application: queuedApplication } = await seedApplication();
  const { application: processingApplication } = await seedApplication();
  const controller = controllerWithTeam();
  const queuedBatch = await controller.createBulkApplicationUpdate(
    recruiterRequest(),
    TEAM_PK,
    interviewPayload([String(queuedApplication._id)]),
  );
  const processingBatch = await controller.createBulkApplicationUpdate(
    recruiterRequest(),
    TEAM_PK,
    interviewPayload([String(processingApplication._id)]),
  );
  await BulkApplicationUpdateJob.updateOne(
    { _id: processingBatch.jobId },
    { $set: { status: BulkApplicationUpdateStatus.PROCESSING } },
  );

  const recoveredJobIds = [];
  await recoverQueuedBulkApplicationUpdates(async (jobId) => {
    recoveredJobIds.push(jobId);
  });

  assert.deepEqual(recoveredJobIds, [queuedBatch.jobId]);
});

test("email failures remain retryable without repeating the stage change", async () => {
  const { application } = await seedApplication();
  const controller = controllerWithTeam();
  const created = await controller.createBulkApplicationUpdate(
    recruiterRequest(),
    TEAM_PK,
    {
      applicationIds: [String(application._id)],
      stage: ApplicationStage.REJECTED,
    },
  );
  let sendAttempts = 0;
  const batchWebhooks = [];
  WebhookClient.prototype.send = async (event) => {
    batchWebhooks.push(event);
    return "delivered";
  };
  EmailClient.prototype.send = async () => {
    sendAttempts += 1;
    throw new Error("SMTP unavailable");
  };

  await DefinedJobs.sendBulkApplicationUpdates.workerFunction({
    attrs: { data: { jobId: created.jobId } },
  });

  const failedRecipient = await BulkApplicationUpdateRecipient.findOne({
    jobId: created.jobId,
  });
  assert.equal(failedRecipient.status, BulkApplicationRecipientStatus.FAILED);
  assert.equal(failedRecipient.failurePhase, "email");
  assert.equal(failedRecipient.emailSubmissionStatus, "failed");
  assert.equal(
    batchWebhooks[0].data.recipients[0].submissionStatus,
    "failed",
  );
  assert.ok(failedRecipient.stageChangedAt);
  assert.ok(failedRecipient.emailAttemptStartedAt);
  assert.equal(
    (await Application.findById(application._id)).stageUpdateLock.operationId,
    created.jobId,
  );

  await DefinedJobs.sendBulkApplicationUpdates.workerFunction({
    attrs: { data: { jobId: created.jobId } },
  });
  assert.equal(batchWebhooks.length, 1, "completed batch webhook is idempotent");
  assert.equal(sendAttempts, 1, "failed email must not retry automatically");

  const originalHistoryLength = (
    await Application.findById(application._id)
  ).stageHistory.length;
  let retriedEmail;
  EmailClient.prototype.send = async (request) => {
    sendAttempts += 1;
    retriedEmail = request;
    return acceptedEmailResult(request);
  };
  const retryResult = await controller.retryBulkApplicationUpdate(
    recruiterRequest(),
    TEAM_PK,
    created.jobId,
  );
  assert.equal(retryResult.queuedRecipients, 1);
  assert.equal(scheduledJobs.length, 2);

  await DefinedJobs.sendBulkApplicationUpdates.workerFunction({
    attrs: { data: { jobId: created.jobId } },
  });
  const completedRecipient = await BulkApplicationUpdateRecipient.findOne({
    jobId: created.jobId,
  });
  const finalApplication = await Application.findById(application._id);

  assert.equal(completedRecipient.status, BulkApplicationRecipientStatus.SENT);
  assert.equal(batchWebhooks.length, 2, "retry emits an updated batch event");
  assert.equal(
    batchWebhooks[1].data.recipients[0].submissionStatus,
    "accepted",
  );
  assert.equal(retriedEmail.templateName, "RecruitApplicationDeclined");
  assert.equal(finalApplication.stageHistory.length, originalHistoryLength);
  assert.equal(finalApplication.stageUpdateLock?.operationId, undefined);
  assert.ok(completedRecipient.emailAttemptStartedAt);
});

test("a worker restart does not resend an email with an uncertain outcome", async () => {
  const { application } = await seedApplication();
  const controller = controllerWithTeam();
  const created = await controller.createBulkApplicationUpdate(
    recruiterRequest(),
    TEAM_PK,
    {
      applicationIds: [String(application._id)],
      stage: ApplicationStage.REJECTED,
    },
  );
  const recipient = await BulkApplicationUpdateRecipient.findOne({
    jobId: created.jobId,
  });
  const changedAt = new Date();
  const applicationDoc = await Application.findById(application._id);
  applicationDoc.stage = ApplicationStage.REJECTED;
  applicationDoc.stageHistory.push({
    stage: ApplicationStage.REJECTED,
    changedAt,
    changedBy: "Recruiter (recruiter)",
    bulkJobId: created.jobId,
  });
  await applicationDoc.save();

  recipient.status = BulkApplicationRecipientStatus.PROCESSING;
  recipient.stageChangedAt = changedAt;
  recipient.emailAttemptStartedAt = new Date();
  await recipient.save();

  let sendAttempts = 0;
  EmailClient.prototype.send = async () => {
    sendAttempts += 1;
  };
  await DefinedJobs.sendBulkApplicationUpdates.workerFunction({
    attrs: { data: { jobId: created.jobId } },
  });

  const interruptedRecipient =
    await BulkApplicationUpdateRecipient.findById(recipient._id);
  assert.equal(sendAttempts, 0);
  assert.equal(
    interruptedRecipient.status,
    BulkApplicationRecipientStatus.FAILED,
  );
  assert.equal(interruptedRecipient.failurePhase, "email");
  assert.match(interruptedRecipient.error, /delivery is uncertain/i);
  assert.equal(
    (await Application.findById(application._id)).stageUpdateLock
      ?.operationId,
    created.jobId,
  );

  const retryResult = await controller.retryBulkApplicationUpdate(
    recruiterRequest(),
    TEAM_PK,
    created.jobId,
  );
  assert.equal(retryResult.queuedRecipients, 1);
  const retryingRecipient =
    await BulkApplicationUpdateRecipient.findById(recipient._id);
  assert.equal(retryingRecipient.emailAttemptStartedAt, undefined);
});

test("a queue outage is recorded and can be retried", async () => {
  const { application } = await seedApplication();
  const controller = controllerWithTeam();
  agendaClient.scheduleJobOnce = async () => {
    throw new Error("Agenda unavailable");
  };

  const created = await controller.createBulkApplicationUpdate(
    recruiterRequest(),
    TEAM_PK,
    {
      applicationIds: [String(application._id)],
      stage: ApplicationStage.REJECTED,
    },
  );
  assert.equal(created.error, "QueueUnavailable");

  const failedRecipient = await BulkApplicationUpdateRecipient.findOne({
    jobId: created.jobId,
  });
  assert.equal(failedRecipient.failurePhase, "queue");
  assert.equal(failedRecipient.status, BulkApplicationRecipientStatus.FAILED);
  assert.equal(
    (await Application.findById(application._id)).stageUpdateLock?.operationId,
    undefined,
  );

  agendaClient.scheduleJobOnce = async (data) => scheduledJobs.push(data);
  const retryResult = await controller.retryBulkApplicationUpdate(
    recruiterRequest(),
    TEAM_PK,
    created.jobId,
  );
  const queuedRecipient = await BulkApplicationUpdateRecipient.findById(
    failedRecipient._id,
  );
  assert.equal(retryResult.queuedRecipients, 1);
  assert.equal(
    (await Application.findById(application._id)).stageUpdateLock?.operationId,
    created.jobId,
  );
  assert.equal(queuedRecipient.status, BulkApplicationRecipientStatus.PENDING);
  assert.equal(queuedRecipient.stageChangedAt, undefined);
  assert.equal(scheduledJobs.length, 1);

  EmailClient.prototype.send = async (request) =>
    acceptedEmailResult(request);
  await DefinedJobs.sendBulkApplicationUpdates.workerFunction({
    attrs: { data: { jobId: created.jobId } },
  });
  assert.equal(
    (await BulkApplicationUpdateRecipient.findById(failedRecipient._id)).status,
    BulkApplicationRecipientStatus.SENT,
  );
  assert.equal(
    (await Application.findById(application._id)).stageUpdateLock
      ?.operationId,
    undefined,
  );
});

test("Potential Hire batches update stages without sending applicant email", async () => {
  const { applicant, application } = await seedApplication(
    ApplicationStage.INTERVIEW,
  );
  const controller = controllerWithTeam();

  const result = await controller.createBulkApplicationUpdate(
    recruiterRequest(),
    TEAM_PK,
    {
      applicationIds: [String(application._id)],
      stage: ApplicationStage.POTENTIAL_HIRE,
    },
  );

  assert.equal(result.queued, true);
  assert.equal(result.queuedRecipients, 1);
  assert.equal(scheduledJobs.length, 1);

  const sent = [];
  EmailClient.prototype.send = async (request) => {
    sent.push(request);
  };
  await DefinedJobs.sendBulkApplicationUpdates.workerFunction({
    attrs: { data: { jobId: result.jobId } },
  });

  const updatedApplication = await Application.findById(application._id);
  const recipient = await BulkApplicationUpdateRecipient.findOne({
    jobId: result.jobId,
    applicationId: String(application._id),
  });
  const summaries = await controller.getBulkApplicationUpdates(
    recruiterRequest(),
    TEAM_PK,
  );

  assert.equal(updatedApplication.stage, ApplicationStage.POTENTIAL_HIRE);
  assert.equal(updatedApplication.stageHistory.at(-1).bulkJobId, result.jobId);
  assert.equal(recipient.status, BulkApplicationRecipientStatus.UPDATED);
  assert.equal(recipient.email, applicant.email);
  assert.equal(sent.length, 0);
  assert.equal(
    summaries.find((summary) => summary.jobId === result.jobId).counts.updated,
    1,
  );
});

test("bulk updates do not support Hired transitions", async () => {
  const { application } = await seedApplication(ApplicationStage.INTERVIEW);
  const controller = controllerWithTeam();

  const result = await controller.createBulkApplicationUpdate(
    recruiterRequest(),
    TEAM_PK,
    {
      applicationIds: [String(application._id)],
      stage: ApplicationStage.HIRED,
    },
  );

  assert.equal(result.error, "BadRequest");
  assert.equal(scheduledJobs.length, 0);
});
