const assert = require('node:assert/strict');
const { test } = require('node:test');
const { SurveyController } = require('../../dist/controllers/SurveyController');
const { MonthlySurveyAssignment } = require('../../dist/models/MonthlySurveyAssignment');
const { SurveyResponse } = require('../../dist/models/SurveyResponse');
const { SurveyRound } = require('../../dist/models/SurveyRound');

const id = '507f1f77bcf86cd799439011';
const request = { session: { authorizedUser: { pk: 7 } } };
const answers = [{ questionKey: 'lead_design', value: null }, { questionKey: 'lead_guidance', value: 3 }];
const assignment = {
  _id: id, respondentPk: '7', respondentRole: 'engineer', rateePk: '8',
  rateeRole: 'tech_lead', projectPk: 'p', roundId: 'r',
  status: 'pending', questionKeys: answers.map(answer => answer.questionKey),
};

function fixture(t, { assigned = assignment, open = true, existing = null } = {}) {
  const calls = { writes: [] };
  t.mock.method(MonthlySurveyAssignment, 'findOne', filter => {
    calls.filter = filter;
    return { lean: async () => assigned };
  });
  t.mock.method(MonthlySurveyAssignment, 'updateOne', async (filter, update) => {
    calls.update = { filter, update };
  });
  t.mock.method(SurveyRound, 'exists', async filter => {
    calls.round = filter;
    return open;
  });
  t.mock.method(SurveyResponse, 'findOne', () => ({ select: () => ({ lean: async () => existing }) }));
  t.mock.method(SurveyResponse, 'init', async () => {});
  t.mock.method(SurveyResponse, 'create', async response => {
    if (calls.writes.length) throw Object.assign(new Error('duplicate'), { code: 11000 });
    calls.writes.push(response);
  });
  return calls;
}

function submit(payload = answers, req = request, assignmentId = id) {
  return new SurveyController().submitAssignment(req, assignmentId, { answers: payload });
}

test('saves explicit N/A with server-owned metadata and one timestamp', async t => {
  const calls = fixture(t);
  await submit();
  assert.deepEqual(calls.filter, { _id: id, respondentPk: '7' });
  assert.deepEqual(calls.round, {
    roundId: 'r', status: 'open',
    opensAt: { $lte: calls.writes[0].submittedAt },
    closesAt: { $gt: calls.writes[0].submittedAt },
  });
  assert.deepEqual(calls.writes[0].answers, answers);
  assert.equal(calls.writes[0].rateePk, '8');
  assert.deepEqual(calls.update, {
    filter: { _id: id, status: 'pending' },
    update: { $set: { status: 'submitted', submittedAt: calls.writes[0].submittedAt } },
  });
});

test('rejects unauthenticated requests and inaccessible or malformed IDs', async t => {
  const calls = fixture(t, { assigned: null });
  await assert.rejects(submit(answers, {}), { status: 401 });
  await assert.rejects(submit(answers, request, 'invalid'), { status: 404 });
  assert.equal(calls.filter, undefined);
  await assert.rejects(submit(), { status: 404 });
  assert.deepEqual(calls.writes, []);
});

test('rejects missing, duplicate and extra questions and invalid answer values', async t => {
  const calls = fixture(t);
  const invalidPayloads = [
    [answers[0]],
    [answers[0], answers[0]],
    [...answers, { questionKey: 'extra', value: 1 }],
    [answers[0], { questionKey: 'lead_guidance' }],
    [answers[0], { questionKey: 'lead_guidance', value: 4 }],
    [answers[0], { questionKey: 'lead_guidance', value: '3' }],
  ];
  for (const payload of invalidPayloads) {
    await assert.rejects(submit(payload), { status: 400 });
  }
  assert.deepEqual(calls.writes, []);
});

test('rejects submissions to closed rounds', async t => {
  const calls = fixture(t, { open: false });
  await assert.rejects(submit(), { status: 409, message: 'Survey round is closed' });
  assert.deepEqual(calls.writes, []);
});

test('repairs a pending assignment with an existing response even after the round closes', async t => {
  const submittedAt = new Date(0);
  const calls = fixture(t, { open: false, existing: { submittedAt } });
  await assert.rejects(submit(), { status: 409, message: 'Survey assignment already submitted' });
  assert.equal(calls.update.update.$set.submittedAt, submittedAt);
  assert.deepEqual(calls.writes, []);
});

test('maps a concurrent duplicate insert to 409', async t => {
  const calls = fixture(t);
  const results = await Promise.allSettled([submit(), submit()]);
  assert.deepEqual(results.map(result => result.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(results.find(result => result.status === 'rejected').reason.status, 409);
  assert.equal(calls.writes.length, 1);
});
