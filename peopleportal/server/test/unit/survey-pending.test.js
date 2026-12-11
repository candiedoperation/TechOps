const assert = require('node:assert/strict');
const { test } = require('node:test');
const { SurveyController } = require('../../dist/controllers/SurveyController');
const { SurveyRound } = require('../../dist/models/SurveyRound');
const { MonthlySurveyAssignment } = require('../../dist/models/MonthlySurveyAssignment');
const { SurveyResponse } = require('../../dist/models/SurveyResponse');
const authentik = require('../../dist/clients/AuthentikClient');
const { SURVEY_VERSION } = require('../../dist/config/surveyQuestions');
const req = { session: { authorizedUser: { pk: 7 } } };

function fixture(t, { rounds, assignments, responses = [] } = {}) {
  const filters = {};
  t.mock.method(SurveyRound, 'find', filter => {
    filters.rounds = filter;
    return { select: () => ({ lean: async () => rounds ?? [{ roundId: 'r', surveyVersion: SURVEY_VERSION }] }) };
  });
  t.mock.method(MonthlySurveyAssignment, 'find', filter => {
    filters.assignments = filter;
    return { select: () => ({ sort: () => ({ lean: async () => assignments ?? [
      { _id: 'a', roundId: 'r', projectPk: 'p', rateePk: '8', rateeRole: 'tech_lead', questionKeys: ['lead_design'] },
    ] }) }) };
  });
  t.mock.method(SurveyResponse, 'find', () => ({ select: () => ({ lean: async () => responses }) }));
  const calls = [];
  t.mock.method(authentik, 'AuthentikClient', function () {
    this.getUserInfo = async pk => { calls.push(['user', pk]); return { name: 'Alex', email: 'private' }; };
    this.getGroupInfo = async pk => { calls.push(['project', pk]); return { name: 'internal', attributes: { friendlyName: 'Horizon' } }; };
  });
  return { filters, calls };
}

test('pending cards use caller identity, open time window, exact questions and a privacy-safe response', async t => {
  const { filters } = fixture(t);
  const result = await new SurveyController().getPendingAssignments(req);
  assert.equal(filters.rounds.status, 'open');
  assert.ok(filters.rounds.opensAt.$lte instanceof Date);
  assert.equal(filters.rounds.opensAt.$lte, filters.rounds.closesAt.$gt);
  assert.deepEqual(filters.assignments, { respondentPk: '7', status: 'pending', roundId: { $in: ['r'] } });
  const card = result.assignments[0];
  assert.deepEqual(Object.keys(card).sort(), ['assignmentId', 'project', 'questions', 'ratee', 'roundId']);
  assert.deepEqual(card.ratee, { name: 'Alex', role: 'tech_lead' });
  assert.deepEqual(card.project, { name: 'Horizon' });
  assert.deepEqual(card.questions.map(q => q.key), ['lead_design']);
  assert.deepEqual(card.questions[0].options.map(o => o.value), [1, 2, 3, null]);
  assert.equal(JSON.stringify(result).includes('private'), false);
});

test('no open rounds returns empty without querying assignments or directory', async t => {
  const { filters, calls } = fixture(t, { rounds: [] });
  assert.deepEqual(await new SurveyController().getPendingAssignments(req), { assignments: [] });
  assert.equal(filters.assignments, undefined);
  assert.deepEqual(calls, []);
});

test('no pending assignments returns empty without directory reads', async t => {
  const { calls } = fixture(t, { assignments: [] });
  assert.deepEqual(await new SurveyController().getPendingAssignments(req), { assignments: [] });
  assert.deepEqual(calls, []);
});

test('missing session is rejected before reading data', async t => {
  const { filters } = fixture(t);
  await assert.rejects(() => new SurveyController().getPendingAssignments({}), { status: 401 });
  assert.deepEqual(filters, {});
});

test('unsupported versions and unknown question keys fail rather than showing different questions', async t => {
  fixture(t, { rounds: [{ roundId: 'r', surveyVersion: 'future' }] });
  await assert.rejects(() => new SurveyController().getPendingAssignments(req), { status: 503 });
});

test('unknown question keys fail rather than silently omitting required questions', async t => {
  fixture(t, { assignments: [{ _id: 'a', roundId: 'r', projectPk: 'p', rateePk: '8', rateeRole: 'tech_lead', questionKeys: ['unknown'] }] });
  await assert.rejects(() => new SurveyController().getPendingAssignments(req), { status: 503 });
});

test('generated route requires oidc authentication', () => {
  const fs = require('node:fs');
  const routes = fs.readFileSync(require.resolve('../../dist/routes'), 'utf8');
  assert.match(routes.replace(/\s/g, ''), /app.get\('\/api\/surveys\/me',[\s\S]*?authenticateMiddleware\(\[\{"oidc":\[\]\}\]\)/);
});

test('a saved response hides its card even if the assignment status is still pending', async t => {
  const { calls } = fixture(t, { responses: [{ assignmentId: 'a' }] });
  assert.deepEqual(await new SurveyController().getPendingAssignments(req), { assignments: [] });
  assert.deepEqual(calls, []);
});
