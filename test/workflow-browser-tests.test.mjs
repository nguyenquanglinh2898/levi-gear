import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Runs the Workflow scripts of create-feature and fix-bug against a scripted `agent`, to check what
// they call when browser tests are on or off, and which model and effort QA gets for its test cases.
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'usecases');
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
const ids = (n) => Array.from({ length: n }, (_, i) => `TC-X-00${i + 1}`);

async function run(usecase, args, handlers) {
  const source = fs.readFileSync(path.join(ROOT, usecase, 'workflow.js'), 'utf8').replace(/^export const meta = [\s\S]*?^\}$/m, '');
  const calls = [];
  const agent = async (prompt, opts = {}) => {
    calls.push({ label: opts.label, opts, prompt });
    const key = Object.keys(handlers).find((k) => opts.label === k || opts.label.startsWith(`${k}-`) || opts.label.startsWith(`${k}:`));
    if (!key) throw new Error(`no scripted answer for ${opts.label}`);
    return handlers[key](opts, prompt);
  };
  const result = await new AsyncFunction('args', 'agent', 'parallel', 'phase', 'log', source)(
    args,
    agent,
    (fns) => Promise.all(fns.map((f) => f())),
    () => {},
    () => {},
  );
  return { result, calls };
}

const ok = { exitCode: 0, summary: '' };
const APP = { start: 'npm start', url: 'http://localhost:3000', notes: '' };
const REVIEW_OK = { approved: true, summary: 'fine', findings: [] };

const FEATURE_ARGS = { slug: 'x', feature: 'x', spec: 's.md', plan: 'p.md', featureId: 'X', testBase: 'docs/tests/x', skillDir: '.claude/skills/levi-create-feature' };
const featureHandlers = (e2e) => ({
  baseline: () => ({ head: 'abc', dirty: [] }),
  'teamlead:plan': () => ({
    status: 'DONE', summary: '', criteria: ['AC-1'], hasUi: true, testSetup: '', testCommand: 't', suiteCommand: '', app: APP,
    testGroups: [{ id: 'g1', area: 'a', criteria: ['AC-1'], location: 'test/' }],
    batches: [[{ id: 'T1', title: 't', owner: 'levi-developer', criteria: ['AC-1'], areas: 'src' }]],
    questions: [],
  }),
  'developer:tests': () => ({ status: 'DONE', summary: '', files: ['test/a.test.js'], scenarioCount: 0, questions: [] }),
  'red-run': () => ({ exitCode: 1, summary: 'fails' }),
  'teamlead:review-tests': () => ({ approved: true, issues: [], testCommand: '', questions: [] }),
  'qa:scenarios': () => ({ status: 'DONE', summary: '', files: [], scenarioCount: 2, questions: [] }),
  'pm:review-scenarios': () => ({ approved: true, issues: [], testCommand: '', questions: [] }),
  lock: () => ok,
  'qa-snapshot': () => ok,
  'qa-restore': () => ok,
  'developer:T1': () => ({ status: 'DONE', summary: '', files: [], blockers: [] }),
  gate: () => ({ restored: [], testsExit: 0, suiteExit: 0, failures: '' }),
  'changed-files': () => ({ files: [] }),
  'teamlead:review': () => REVIEW_OK,
  'qa:e2e': e2e,
});

const BUG_ARGS = { slug: 'x', base: 'origin/main', allMerged: true, featureId: 'X', testBase: 'docs/tests/bugs/x', skillDir: '.claude/skills/levi-fix-bug' };
const bugHandlers = (e2e) => ({
  baseline: () => ({ head: 'abc', dirty: [] }),
  'qa:scenarios': () => ({ status: 'DONE', summary: '', scenarioCount: 2, questions: [] }),
  'developer:investigate': () => ({
    status: 'DONE', summary: '', isBug: true, rootCause: 'r', locations: [], bugTests: ['test/b.test.js'], wroteTests: true,
    testCommand: 't', suiteCommand: '', app: APP, hasUi: true, questions: [],
  }),
  'red-run': () => ({ exitCode: 1, summary: 'fails' }),
  'lock-tests': () => ok,
  'qa-snapshot': () => ok,
  'qa-restore': () => ok,
  'developer:fix': () => ({ status: 'DONE', summary: '', files: [], blockers: [] }),
  gate: () => ({ restored: [], testsExit: 0, suiteExit: 0, failures: '' }),
  'changed-files': () => ({ files: [] }),
  'teamlead:review': () => REVIEW_OK,
  'qa:e2e': e2e,
});

const passAll = () => ({ status: 'DONE', summary: '', results: ids(2).map((id) => ({ id, result: 'PASS', evidence: 'ok' })), skipped: [] });
const isE2e = (c) => c.label.startsWith('qa:e2e');

for (const [usecase, args, handlers, qaWriteLabels] of [
  ['create-feature', FEATURE_ARGS, featureHandlers, ['qa:scenarios']],
  ['fix-bug', BUG_ARGS, bugHandlers, ['qa:scenarios']],
]) {
  test(`${usecase}: browser tests off (explicitly or missing) never run E2E and report every case as not run`, async () => {
    for (const extra of [{ browserTests: false }, {}]) {
      const { result, calls } = await run(usecase, { ...args, ...extra }, handlers(passAll));
      assert.equal(result.status, 'done');
      assert.equal(calls.filter(isE2e).length, 0);
      assert.equal(result.browserTests, false);
      assert.deepEqual(result.notRun, ids(2));
      // The test cases are still checked against the snapshot once the review approves.
      assert.ok(calls.some((c) => c.label === 'qa-restore'));
    }
  });

  test(`${usecase}: browser tests on run E2E once and pass when every case passes`, async () => {
    const { result, calls } = await run(usecase, { ...args, browserTests: true }, handlers(passAll));
    assert.equal(result.status, 'done');
    assert.equal(calls.filter(isE2e).length, 1);
    assert.equal(result.browserTests, true);
    assert.deepEqual(result.notRun, []);
  });

  test(`${usecase}: a browser scope leaves the other cases out of the verdict and lists them as not run`, async () => {
    const scoped = () => ({ status: 'DONE', summary: '', results: [{ id: 'TC-X-001', result: 'PASS', evidence: 'ok' }], skipped: ['TC-X-002'] });
    const { result, calls } = await run(usecase, { ...args, browserTests: true, browserScope: 'only the first case' }, handlers(scoped));
    assert.equal(result.status, 'done');
    assert.deepEqual(result.notRun, ['TC-X-002']);
    assert.match(calls.find(isE2e).prompt, /only the first case/);
  });

  test(`${usecase}: QA writes test cases with opus and high effort, and runs them with its defaults`, async () => {
    const { calls } = await run(usecase, { ...args, browserTests: true }, handlers(passAll));
    for (const label of qaWriteLabels) {
      const call = calls.find((c) => c.label === label);
      assert.equal(call.opts.model, 'opus', label);
      assert.equal(call.opts.effort, 'high', label);
    }
    const e2e = calls.find(isE2e);
    assert.equal(e2e.opts.model, undefined);
    assert.equal(e2e.opts.effort, undefined);
  });
}

test('create-feature: the scenario fix steps also use opus and high effort', async () => {
  let reviews = 0;
  const handlers = featureHandlers(passAll);
  handlers['pm:review-scenarios'] = () => ({ approved: ++reviews > 1, issues: [{ file: 'f', criterion: 'AC-1', problem: 'p', fix: 'f' }], testCommand: '', questions: [] });
  handlers['qa:fix-scenarios'] = () => ({ status: 'DONE', summary: '', files: [], scenarioCount: 2, questions: [] });
  const { calls } = await run('create-feature', FEATURE_ARGS, handlers);
  const fix = calls.find((c) => c.label.startsWith('qa:fix-scenarios'));
  assert.equal(fix.opts.model, 'opus');
  assert.equal(fix.opts.effort, 'high');
});

// With browser tests off, no agent may be told to return or run a command that opens a browser.
for (const [usecase, args, handlers, labels] of [
  ['create-feature', FEATURE_ARGS, featureHandlers, ['teamlead:plan', 'developer:tests-g1', 'teamlead:review-tests-1']],
  ['fix-bug', BUG_ARGS, bugHandlers, ['developer:investigate']],
]) {
  test(`${usecase}: the commands and tests of a run without browser tests must not open a browser`, async () => {
    for (const [extra, expected] of [[{}, true], [{ browserTests: false }, true], [{ browserTests: true }, false]]) {
      const { calls } = await run(usecase, { ...args, ...extra }, handlers(passAll));
      for (const label of labels) {
        const call = calls.find((c) => c.label === label);
        assert.equal(/Browser tests are off for this run/.test(call.prompt), expected, `${label} ${JSON.stringify(extra)}`);
      }
    }
  });
}
