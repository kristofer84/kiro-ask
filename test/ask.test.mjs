import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateInput, buildQuestionForm, buildReviewForm, normalizeAnswer, runAsk } from '../server/ask.mjs';
import { createServer } from '../server/index.mjs';

const single = {
  id: 'db', header: 'Database', prompt: 'Which database?',
  options: [{ label: 'Postgres', description: 'relational', recommended: true }, { label: 'SQLite' }],
};
const multi = {
  id: 'feat', prompt: 'Which features?', multiSelect: true, optionNotes: true,
  options: [{ label: 'Auth' }, { label: 'Search', recommended: true }, { label: 'Export' }],
};

test('validateInput rejects bad input', () => {
  assert.throws(() => validateInput({}), /non-empty/);
  assert.throws(() => validateInput({ questions: [{ id: 'a' }] }), /prompt/);
  assert.throws(() => validateInput({ questions: [{ id: 'a', prompt: 'x' }, { id: 'a', prompt: 'y' }] }), /duplicate question id/);
  assert.throws(() => validateInput({ questions: [{ id: 'a', prompt: 'x', options: [{ label: 'A' }, { label: 'A' }] }] }), /duplicate option/);
  assert.throws(() => validateInput({ questions: [{ id: 'a', prompt: 'x', allowOther: false }] }), /needs options/);
});

test('single-select form: oneOf with recommended marker, no preselect, descriptions in message', () => {
  const [q] = validateInput({ questions: [single] }).questions;
  const f = buildQuestionForm(q, 0, 2, 'Setup');
  assert.equal(f.mode, 'form');
  assert.match(f.message, /^Setup – Question 1\/2 · Database/);
  assert.match(f.message, /1\. Postgres \(recommended\) – relational/);
  const p = f.requestedSchema.properties;
  assert.deepEqual(p.choice.oneOf, [{ const: 'o1', title: 'Postgres (recommended)' }, { const: 'o2', title: 'SQLite' }]);
  assert.equal(p.choice.default, undefined);
  assert.ok(p.other && p.note);
  assert.equal(f.requestedSchema.required, undefined);
  // No array-typed fields: Kiro's form renderer drops them.
  assert.ok(Object.values(p).every((s) => s.type !== 'array'));
});

test('multi-select form: one boolean per option plus option notes', () => {
  const [q] = validateInput({ questions: [multi] }).questions;
  const form = buildQuestionForm(q, 0, 1);
  assert.doesNotMatch(form.message, /Auth/);
  const p = form.requestedSchema.properties;
  assert.deepEqual(['o1', 'o2', 'o3'].map((k) => p[k].type), ['boolean', 'boolean', 'boolean']);
  assert.equal(p.o2.title, 'Search (recommended)');
  assert.ok(Object.values(p).every((s) => s.default === undefined));
  assert.equal(p.note_o3.title, 'Note on: Export');
});

test('free-text-only question and allowOther:false', () => {
  const { questions } = validateInput({ questions: [{ id: 'name', prompt: 'Project name?' }, { ...single, id: 's2', allowOther: false, required: true }] });
  assert.deepEqual(Object.keys(buildQuestionForm(questions[0], 0, 2).requestedSchema.properties), ['other', 'note']);
  const f2 = buildQuestionForm(questions[1], 1, 2).requestedSchema;
  assert.equal(f2.properties.other, undefined);
  assert.deepEqual(f2.required, ['choice']);
});

test('normalizeAnswer maps ids back to labels and trims', () => {
  const { questions: [s, m] } = validateInput({ questions: [single, multi] });
  assert.deepEqual(normalizeAnswer(s, { action: 'accept', content: { choice: 'o2', other: '  ', note: ' fast ' } }),
    { id: 'db', selected: ['SQLite'], other: null, note: 'fast', optionNotes: {}, skipped: false });
  assert.deepEqual(normalizeAnswer(m, { action: 'accept', content: { o1: true, o2: false, o3: true, note_o1: 'SSO', other: 'Billing' } }),
    { id: 'feat', selected: ['Auth', 'Export'], other: 'Billing', note: null, optionNotes: { Auth: 'SSO' }, skipped: false });
  assert.equal(normalizeAnswer(s, { action: 'decline' }).skipped, true);
  assert.deepEqual(normalizeAnswer(s, { action: 'accept', content: { choice: 'bogus' } }).selected, []);
});

const fakeElicit = (responses) => {
  const calls = [];
  const fn = async (params) => { calls.push(params); return responses.shift(); };
  fn.calls = calls;
  return fn;
};

test('runAsk: full flow with review submit', async () => {
  const elicit = fakeElicit([
    { action: 'accept', content: { choice: 'o1' } },
    { action: 'decline' },
    { action: 'accept', content: { action: 'submit', note: 'thanks' } },
  ]);
  const r = await runAsk({ questions: [single, multi] }, elicit);
  assert.equal(r.status, 'submitted');
  assert.equal(r.note, 'thanks');
  assert.deepEqual(r.answers.map((a) => [a.id, a.selected, a.skipped]), [['db', ['Postgres'], false], ['feat', [], true]]);
  assert.equal(elicit.calls.length, 3);
  assert.match(elicit.calls[2].message, /Database: Postgres\n• feat: \(skipped\)/);
  assert.equal(elicit.calls[2].requestedSchema.properties.action.default, 'submit');
});

test('runAsk: elaborate, cancel on review, esc mid-flow, review disabled', async () => {
  assert.equal((await runAsk({ questions: [single] }, fakeElicit([{ action: 'accept', content: { choice: 'o1', note: 'why?' } }, { action: 'accept', content: { action: 'elaborate' } }]))).status, 'elaborate');
  assert.equal((await runAsk({ questions: [single] }, fakeElicit([{ action: 'accept', content: {} }, { action: 'cancel' }]))).status, 'cancelled');
  const esc = await runAsk({ questions: [single, multi] }, fakeElicit([{ action: 'cancel' }]));
  assert.equal(esc.status, 'cancelled');
  assert.deepEqual(esc.answers.map((a) => a.skipped), [true, true]);
  const noReview = fakeElicit([{ action: 'accept', content: { choice: 'o2' } }]);
  assert.equal((await runAsk({ questions: [single], review: false }, noReview)).status, 'submitted');
  assert.equal(noReview.calls.length, 1);
});

test('server: initialize, tools/list, tools/call round-trip via elicitation', async () => {
  const out = [];
  const srv = createServer((s) => out.push(JSON.parse(s)));
  const last = () => out[out.length - 1];
  srv.handleLine(JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: { elicitation: { form: {}, url: {} } } } }));
  assert.equal(last().result.protocolVersion, '2025-11-25');
  srv.handleLine(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }));
  assert.equal(last().result.tools[0].name, 'ask_user');
  srv.handleLine(JSON.stringify({ jsonrpc: '2.0', id: 'x', method: 'server/discover' }));
  assert.equal(last().error.code, -32601);
  srv.handleLine(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'ask_user', arguments: { questions: [single], review: false } } }));
  await new Promise((r) => setImmediate(r));
  const req = last();
  assert.equal(req.method, 'elicitation/create');
  srv.handleLine(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { action: 'accept', content: { choice: 'o1', other: 'or MySQL' } } }));
  await new Promise((r) => setImmediate(r));
  const res = last();
  assert.equal(res.id, 2);
  assert.deepEqual(res.result.structuredContent.answers[0].selected, ['Postgres']);
  assert.equal(res.result.structuredContent.answers[0].other, 'or MySQL');
});

test('server: no elicitation capability -> unsupported; bad args -> isError', async () => {
  const out = [];
  const srv = createServer((s) => out.push(JSON.parse(s)));
  srv.handleLine(JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { capabilities: {} } }));
  srv.handleLine(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask_user', arguments: { questions: [single] } } }));
  await new Promise((r) => setImmediate(r));
  assert.equal(out.at(-1).result.structuredContent.status, 'unsupported');
  srv.handleLine(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { capabilities: { elicitation: {} } } }));
  srv.handleLine(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'ask_user', arguments: {} } }));
  await new Promise((r) => setImmediate(r));
  assert.equal(out.at(-1).result.isError, true);
});
