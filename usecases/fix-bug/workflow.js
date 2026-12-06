export const meta = {
  name: 'levi-fix-bug',
  description: 'Fix a bug with TDD: the developer investigates and fixes it while QA writes the scenarios; the teamlead reviews every fix, then, when browser tests are on, QA runs the scenarios end to end until they all pass',
  whenToUse: 'Started by the levi-fix-bug skill once the open points of the bug report are confirmed with the user',
  phases: [
    { title: 'Investigate', detail: 'the developer finds the root cause and makes tests fail on the bug; QA writes the scenarios at the same time' },
    { title: 'Fix', detail: 'fix, unit and feature tests, teamlead review, E2E when browser tests are on; repeat until the review approves and, with browser tests on, every scenario passes' },
  ],
}

// args: { slug, spec?, designs?, base, allMerged?, featureId?, testBase?, browserTests?, browserScope?, skillDir, maxRounds? } — see the skill's SKILL.md.
const A = args || {}
const absent = ['slug', 'base', 'skillDir'].filter((k) => !A[k])
if (absent.length) return { status: 'error', message: `missing args: ${absent.join(', ')}` }

const WORK = `docs/levi/${A.slug}`
const REPORT = `${WORK}/report.md`
const CONFIRMED = `${WORK}/confirmed.md`
const INVESTIGATION = `${WORK}/investigation.md`
const REVIEW = `${WORK}/review.md`
// QA's test cases of the bug, written and run with the test case guide of levi-generate-test-scenarios.
const FEATURE_ID = A.featureId || `BUG-${A.slug.toUpperCase()}`
const TEST_BASE = A.testBase || `docs/tests/bugs/${A.slug}`
const SCENARIOS = `${TEST_BASE}.md`
const SCENARIO_FILES = [SCENARIOS, `${TEST_BASE}.xlsx`]
const CASES = `${WORK}/test-cases.json`
const TEST_GUIDE = `${A.skillDir}/../levi-generate-test-scenarios/references/test-case-guide.md`
const LOCK = `node ${A.skillDir}/../levi-create-feature/scripts/lock-tests.mjs`
const REVIEW_GUIDE = `${A.skillDir}/../levi-code-review/references/review-guide.md`
const LOCK_TESTS = `${WORK}/locked/tests`
// Only QA changes its test cases: a snapshot taken after each QA step restores changes made by anyone else.
const LOCK_SCENARIOS = `${WORK}/locked/scenarios`
const MAX_RED = 3
const MAX_ROUNDS = A.maxRounds || 10
// Browser tests (the E2E run) are slow and optional: the user chooses at the start, and a missing value means no.
const BROWSER = A.browserTests === true
const BROWSER_SCOPE = BROWSER && A.browserScope ? String(A.browserScope) : ''
// QA writes and changes test cases with the strongest setting; running them keeps the agent's default.
const QA_WRITE = { model: 'opus', effort: 'high' }
// With browser tests off, nothing in the run may open a browser: not the new tests, and not the suite the gate runs.
const NO_BROWSER = BROWSER ? '' : '\n\nBrowser tests are off for this run: write or rely on no test that opens a browser (an E2E runner, Playwright, a browser project of Vitest), and make every test command you return (testCommand and suiteCommand) leave out the tests that do.'

const CONTEXT = [
  `Bug report, as the user gave it: ${REPORT}`,
  `Points confirmed with the user (they override any guess): ${CONFIRMED}`,
  `Spec: ${A.spec || 'none; the expected behavior is what the report and the confirmed points say'}`,
  `Designs: ${A.designs || 'none'}`,
  `Work folder: ${WORK}`,
].join('\n')

// ---- schemas ----

const STATUS = { type: 'string', enum: ['DONE', 'DONE_WITH_CONCERNS', 'BLOCKED', 'NEEDS_CONTEXT'] }
const QUESTIONS = {
  type: 'array',
  items: { type: 'string' },
  description: 'Points only the user can settle, that the report, the confirmed points and the spec leave open. Empty when none.',
}
const STRINGS = { type: 'array', items: { type: 'string' } }
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties) })

const INVESTIGATE = obj({
  status: STATUS,
  summary: { type: 'string' },
  isBug: { type: 'boolean', description: 'false when the code does what the spec and the confirmed points expect' },
  rootCause: { type: 'string' },
  locations: {
    type: 'array',
    description: 'The lines at the root cause, in the current working tree',
    items: obj({ file: { type: 'string' }, from: { type: 'integer' }, to: { type: 'integer' } }),
  },
  bugTests: { ...STRINGS, description: 'Test files that fail now because of the bug: the ones you wrote, or existing ones that already cover it' },
  wroteTests: { type: 'boolean', description: 'false when existing tests already covered the bug and none were written' },
  testCommand: { type: 'string', description: 'Shell command that runs the unit and feature tests covering the bug' },
  suiteCommand: { type: 'string', description: 'Shell command that runs the whole test suite; empty when the project has none' },
  app: obj({ start: { type: 'string' }, url: { type: 'string' }, notes: { type: 'string' } }),
  hasUi: { type: 'boolean' },
  questions: QUESTIONS,
})
const WRITTEN = obj({ status: STATUS, summary: { type: 'string' }, scenarioCount: { type: 'integer' }, questions: QUESTIONS })
const RUN = obj({ exitCode: { type: 'integer' }, summary: { type: 'string' } })
const GATE = obj({ restored: STRINGS, testsExit: { type: 'integer' }, suiteExit: { type: 'integer' }, failures: { type: 'string' } })
const BASE = obj({ head: { type: 'string' }, dirty: STRINGS })
const MERGED = obj({ unmerged: { ...STRINGS, description: 'Locations with lines not merged into the base branch, with the reason' } })
const FIXED = obj({ status: STATUS, summary: { type: 'string' }, files: STRINGS, blockers: STRINGS })
const CODE_REVIEW = obj({
  approved: { type: 'boolean' },
  summary: { type: 'string' },
  findings: {
    type: 'array',
    items: obj({ severity: { type: 'string', enum: ['critical', 'warning', 'suggestion'] }, file: { type: 'string' }, problem: { type: 'string' }, fix: { type: 'string' } }),
  },
})
const E2E = obj({
  status: STATUS,
  summary: { type: 'string' },
  results: { type: 'array', items: obj({ id: { type: 'string' }, result: { type: 'string', enum: ['PASS', 'FAIL'] }, evidence: { type: 'string' } }) },
  skipped: { ...STRINGS, description: 'IDs of the cases left out on purpose because of the scope the user set. Empty when no scope was set' },
})

// ---- helpers ----

// Mechanical steps (git, the lock script, running tests) go to a plain agent that only runs commands.
const guard = (label, prompt, schema) =>
  agent(`${prompt}\n\nRun the commands from the project root. Do not create, edit or delete any file yourself, and do not try to fix anything. Report only what you observed.`, {
    label,
    schema,
    effort: 'low',
  })

const questionsOf = (r) => (r && r.questions) || []

const snapshotScenarios = () => guard('qa-snapshot', `Run \`${LOCK} lock ${LOCK_SCENARIOS} ${SCENARIO_FILES.join(' ')}\` and return its exit code, and its output as summary.`, RUN)
const restoreScenarios = () => guard('qa-restore', `Run \`${LOCK} verify ${LOCK_SCENARIOS}\` and return its exit code, and its output as summary.`, RUN)

// ---- QA writes the test cases, apart from the developer ----

async function qaScenarios() {
  const written = await agent(
    `${CONTEXT}

Write the test cases of this bug, following your test case guide, ${TEST_GUIDE} ("The source rule" and "Writing test cases").

Sources (your only ones): the report, the confirmed points, the spec and the designs above. Do not read the application code or anything the developer writes.
Feature ID: ${FEATURE_ID}
Cases file: ${CASES}
Output base: ${TEST_BASE}. If its files exist from an earlier run, they are yours: get the cases back as the guide's "Changing test cases" says and bring them in line with the sources.

On top of the guide:
- Case 1 follows the steps of the report. The next ones cover the nearby cases the same bug could break (other inputs, states, roles).
- Expected results come from the spec and the confirmed points, never from a guess. Put every point they leave open into questions as well.
- Each case can be run end to end, in a browser for UI and otherwise through the API or the CLI, by someone who has only the rendered file and the running app.
- Do not record results: you record them later, when you run the cases.

Return the number of cases as scenarioCount.`,
    { label: 'qa:scenarios', phase: 'Investigate', agentType: 'levi-qa', schema: WRITTEN, ...QA_WRITE },
  )
  if (!written || written.status === 'BLOCKED') return { stop: 'blocked', detail: written ? written.summary : 'QA did not write the scenarios' }
  if (questionsOf(written).length) return { stop: 'questions', questions: written.questions }
  const locked = await snapshotScenarios()
  if (!locked || locked.exitCode !== 0) return { stop: 'blocked', detail: locked ? locked.summary : 'the scenarios could not be locked' }
  return { scenarioCount: written.scenarioCount }
}

// ---- the developer investigates and writes the failing tests (TDD red) ----

async function investigate() {
  let found = await agent(
    `${CONTEXT}

Investigate this bug, test first. Do not fix it yet.

1. Find the root cause in the code: file, function, line range, and why. Look for other places with the same cause. If the code already does what the spec and the confirmed points expect, it is not a bug: say so (isBug=false) and stop.
2. Look at the existing unit and feature tests. If some already cover this bug, they fail now because of it, and they follow the spec and the confirmed points, use them and write nothing (wroteTests=false). Otherwise write the missing unit tests (at the root cause) and feature tests (at the behavior the user saw), with the project's framework and conventions: the reported case and the nearby cases the same cause breaks. Every assertion comes from the spec and the confirmed points.
3. Run them: they must fail now, because of the bug, not because of a typo or a wrong setup.

Write ${INVESTIGATION}: expected against actual, the root cause with its locations, other places with the same cause, the tests that cover the bug, and how you will fix it.
Return also the command that runs the tests covering the bug, the command for the whole suite, and how to start the app for end-to-end tests${BROWSER ? '' : ' (browser tests will not run, so leave app.start, app.url and app.notes empty)'}. After this step the tests that cover the bug are locked: the fix must pass them and nobody may change them.${NO_BROWSER}`,
    { label: 'developer:investigate', phase: 'Investigate', agentType: 'levi-developer', schema: INVESTIGATE },
  )
  for (let i = 1; ; i++) {
    if (!found || found.status === 'BLOCKED') return { stop: 'blocked', detail: found ? found.summary : 'the developer did not finish the investigation' }
    if (questionsOf(found).length) return { stop: 'questions', questions: found.questions }
    if (!found.isBug) return { stop: 'not_a_bug', reason: found.summary }
    if (!found.bugTests.length) return { stop: 'blocked', detail: 'the investigation names no test that covers the bug' }
    const red = await guard(`red-run-${i}`, `Run \`${found.testCommand}\`. The bug is not fixed yet, so some of these tests must fail. Return the exit code, and in summary each failing test with the first line of its error. At most 60 lines.`, RUN)
    if (red && red.exitCode !== 0) return { ...found, red: red.summary }
    if (i >= MAX_RED) return { stop: 'blocked', detail: `after ${MAX_RED} tries, no test fails on the buggy code` }
    found = await agent(
      `${CONTEXT}\n\nThe tests you named (${found.bugTests.join(', ')}) all pass with \`${found.testCommand}\` on the buggy code, so they do not catch the bug. Write or correct the tests so that they fail because of this bug, then return your investigation again, updating ${INVESTIGATION}. Do not fix the bug yet.${NO_BROWSER}`,
      { label: `developer:red-${i}`, phase: 'Investigate', agentType: 'levi-developer', schema: INVESTIGATE },
    )
  }
}

// ---- run both at the same time ----

phase('Investigate')
const base = await guard('baseline', 'Run `git rev-parse HEAD` (use "none" when the repository has no commit yet) and `git status --porcelain`. Return the commit as head and the paths listed by git status as dirty.', BASE)
const scenariosReady = qaScenarios()
const inv = await investigate()
if (inv.stop === 'questions') return { status: 'questions', stage: 'investigation', questions: inv.questions }
if (inv.stop === 'not_a_bug') return { status: 'not_a_bug', reason: inv.reason }
if (inv.stop) return { status: 'blocked', stage: 'investigation', detail: inv.detail }

// A bug is a defect in code already merged into the base branch. A defect in work that is not merged
// yet (a branch under review, uncommitted changes) is a revision of that work, not a bug.
if (!A.allMerged) {
  if (!inv.locations.length) return { status: 'blocked', stage: 'merge check', detail: 'the investigation gives no location for the root cause' }
  const merged = await guard(
    'merged-check',
    `Check whether the code at these locations is merged into \`${A.base}\`:\n${inv.locations.map((l) => `- ${l.file} lines ${l.from}-${l.to}`).join('\n')}\nFor each location, run \`git blame --porcelain -L <from>,<to> -- <file>\` and collect the commit of every line. A line whose commit is all zeros is uncommitted, so not merged. For every other commit, run \`git merge-base --is-ancestor <commit> ${A.base}\`: exit 0 means merged, 1 means not merged. A file git does not track is not merged. List in unmerged every location with at least one line that is not merged, and why.`,
    MERGED,
  )
  if (!merged) return { status: 'blocked', stage: 'merge check', detail: 'the check against the base branch did not complete' }
  if (merged.unmerged.length) return { status: 'unmerged', rootCause: inv.rootCause, unmerged: merged.unmerged }
}

const lockedTests = await guard('lock-tests', `Run \`${LOCK} lock ${LOCK_TESTS} ${inv.bugTests.join(' ')}\` and return its exit code, and its output as summary.`, RUN)
if (!lockedTests || lockedTests.exitCode !== 0) return { status: 'blocked', stage: 'lock', detail: lockedTests ? lockedTests.summary : 'the tests could not be locked' }

const RULES = `The test cases in ${SCENARIO_FILES.join(' and ')} belong to QA: do not edit them; a change by anyone else is undone. Locked files: the tests ${inv.bugTests.join(', ')}. They are the definition of done. Never edit, delete, rename, skip or weaken any of them, and never change test configuration to leave them out. A locked file you change is restored automatically and your work is wasted. When a test fails, the code is wrong: fix the code, at the root cause, without special-casing test inputs.`

const REVIEW_PHASE = 'Fix'
// ---- review of the change: one teamlead, or slices merged by a lead when the change is large ----
// levi-code-review/references/large-changes.md explains why: one reviewer skims a big change and finds problems a few at a time.

const LARGE_CHANGE = 100 // reviewable files; more than this is reviewed in slices
const LARGE_GUIDE = `${A.skillDir}/../levi-code-review/references/large-changes.md`
const FINDING = CODE_REVIEW.properties.findings.items
const CHANGED = obj({ files: { type: 'array', items: obj({ path: { type: 'string' }, lines: { type: 'integer' } }) } })
const SLICES = obj({ slices: { type: 'array', items: obj({ title: { type: 'string' }, files: STRINGS, shares: { type: 'string' } }) } })
const SLICE_REVIEW = obj({ summary: { type: 'string' }, findings: { type: 'array', items: FINDING }, crossSlice: STRINGS, notChecked: STRINGS })

// What is wrong with a split: a slice over the limit, a file in no slice, a file in two slices or not in the change.
const splitProblems = (slices, paths) => {
  const placed = slices.flatMap((s) => s.files)
  return [
    ...slices.filter((s) => s.files.length > LARGE_CHANGE).map((s) => `slice "${s.title}" has ${s.files.length} files, more than ${LARGE_CHANGE}`),
    ...paths.filter((p) => !placed.includes(p)).map((p) => `${p} is in no slice`),
    ...placed.filter((p, i) => placed.indexOf(p) !== i || !paths.includes(p)).map((p) => `${p} is in two slices or not part of the change`),
  ]
}

async function splitChange(round, files) {
  const paths = files.map((f) => f.path)
  const ask = (note) =>
    agent(
      `${CONTEXT}

This change is too large for one reviewer (${paths.length} reviewable files). Split it into slices that are reviewed at the same time, as the "Steps" of ${LARGE_GUIDE} say: at most ${LARGE_CHANGE} files per slice and as few slices as that allows, grouped by what belongs together (a module or feature with its tests, callers, schema and migrations; never by alphabet), every file in exactly one slice. For each slice return a title, its files, and one line on what it shares with the other slices (an interface, a schema, a config). Change nothing and write no file.
The files, with their changed lines:
${files.map((f) => `${f.path} (${f.lines})`).join('\n')}${note}`,
      { label: `teamlead:split-${round}`, phase: REVIEW_PHASE, agentType: 'levi-teamlead', schema: SLICES },
    )
  let split = await ask('')
  let problems = split ? splitProblems(split.slices, paths) : ['no split was returned']
  if (problems.length) {
    split = await ask(`\n\nYour previous split was not valid: ${problems.slice(0, 20).join('; ')}. Return the whole corrected split.`)
    problems = split ? splitProblems(split.slices, paths) : ['no split was returned']
  }
  if (!problems.length) return split.slices
  log(`the lead's split was not usable (${problems[0]}); cutting the file list by path`)
  const sorted = [...paths].sort()
  return Array.from({ length: Math.ceil(sorted.length / LARGE_CHANGE) }, (_, i) => ({
    title: `Files ${i * LARGE_CHANGE + 1}-${Math.min((i + 1) * LARGE_CHANGE, sorted.length)} by path`,
    files: sorted.slice(i * LARGE_CHANGE, (i + 1) * LARGE_CHANGE),
    shares: 'unknown: read the other slices as needed',
  }))
}

// `brief` says what the review is for and what to check; `output` says where the review goes and what blocks.
async function reviewChange(round, brief, output) {
  const changed = await guard(
    `changed-files-${round}`,
    `List the reviewable files of the change: every file that differs from commit ${base.head} (git diff --name-only ${base.head}) and every untracked file (git status --porcelain), leaving out files that were already modified before the run (${base.dirty.join(', ') || 'none'}), generated files, lock files, vendored code and build output. Give each path with its number of changed lines (git diff --numstat ${base.head}; the line count for an untracked file).`,
    CHANGED,
  )
  if (!changed) return null
  const prompt = `${CONTEXT}\n\n${brief}\nFollow ${REVIEW_GUIDE} and the two checklists next to it (security by OWASP Top 10, performance and correctness), but write the findings where and how this prompt says.`
  if (changed.files.length <= LARGE_CHANGE) {
    return agent(`${prompt}\n${output}`, { label: `teamlead:review-${round}`, phase: REVIEW_PHASE, agentType: 'levi-teamlead', schema: CODE_REVIEW })
  }

  log(`round ${round}: ${changed.files.length} reviewable files, so the review is split into slices (${LARGE_GUIDE})`)
  const slices = await splitChange(round, changed.files)
  const others = (i) => slices.map((s, j) => (j === i ? null : `- ${s.title} (${s.files.length} files): shares ${s.shares}`)).filter(Boolean).join('\n')
  const reviewSlice = (s, i) =>
    agent(
      `${prompt}

This change is large (${changed.files.length} reviewable files), so ${slices.length} reviewers each review one slice at the same time, and a lead merges their reports. You review slice ${i + 1}: ${s.title}. It shares: ${s.shares}.
Your files, to review in full:
${s.files.join('\n')}
The other slices:
${others(i)}
Report every finding you can make a case for in your files, in one pass, whatever the severity: nothing is held for a later round, because the author fixes the whole list at once. When a change in your files breaks or relies on code in another slice, report it on your file and name the other location; what only another slice's reviewer can settle goes in crossSlice. Do not write ${REVIEW} or any other file and change nothing: your reply is the review of this slice. Give no verdict for the whole change. Findings carry the same fields as in a full review.`,
      { label: `teamlead:review-${round}-slice-${i + 1}`, phase: REVIEW_PHASE, agentType: 'levi-teamlead', schema: SLICE_REVIEW },
    )
  const reports = [...(await parallel(slices.map((s, i) => () => reviewSlice(s, i))))]
  const failed = slices.map((_, i) => i).filter((i) => !reports[i])
  if (failed.length) {
    const again = await parallel(failed.map((i) => () => reviewSlice(slices[i], i)))
    failed.forEach((i, k) => (reports[i] = again[k]))
  }
  if (reports.some((r) => !r)) return null

  return agent(
    `${prompt}

You are the lead teamlead. ${slices.length} reviewers reviewed this large change in slices; ${LARGE_GUIDE} ("Steps", the merge) says how to combine them. Their reports:
${JSON.stringify(slices.map((s, i) => ({ slice: s.title, files: s.files.length, report: reports[i] })))}
Merge them into the one review: join findings that have one cause (list every location), give equal problems equal severity, settle each crossSlice item by reading the code on both sides, re-read the location of every critical finding before you keep it, keep every valid finding and add nothing else. Do not approve while any slice lists something in notChecked that matters to the verdict.
${output}`,
    { label: `teamlead:review-${round}-merge`, phase: REVIEW_PHASE, agentType: 'levi-teamlead', schema: CODE_REVIEW },
  )
}

// ---- Fix: fix, tests, review, E2E when browser tests are on, until the review approves and every scenario passes ----

phase('Fix')
const gate = () =>
  guard(
    'gate',
    [
      `1. Run \`${LOCK} verify ${LOCK_TESTS}\` and put the paths it lists under "restored" into restored (empty list when intact).`,
      `2. Run \`${inv.testCommand}\` and record its exit code as testsExit.`,
      inv.suiteCommand && inv.suiteCommand !== inv.testCommand
        ? `3. Run \`${inv.suiteCommand}\` and record its exit code as suiteExit.`
        : '3. There is no separate suite: set suiteExit to testsExit.',
      'In failures, summarize every failing or erroring test: file, test name, and the first lines of the error. At most 80 lines. Empty when everything passed.',
    ].join('\n'),
    GATE,
  )

let todo = `Fix the bug as planned in ${INVESTIGATION}. Fix the cause, not the symptom, everywhere it occurs, and keep the change as small as the fix allows.`
let scenarios = null
let last = null
for (let round = 1; round <= MAX_ROUNDS; round++) {
  log(`round ${round}`)
  const fixed = await agent(
    `${CONTEXT}\nInvestigation: ${INVESTIGATION}\n\n${todo}\n\n${RULES}\nWhen done, run \`${inv.testCommand}\`${inv.suiteCommand ? ` and \`${inv.suiteCommand}\`` : ''} and report the real result.`,
    { label: `developer:fix-${round}`, phase: 'Fix', agentType: 'levi-developer', schema: FIXED },
  )
  if (!fixed || fixed.status === 'BLOCKED') return { status: 'blocked', stage: 'fix', detail: fixed ? fixed.blockers : ['the fix did not complete'] }

  // Unit and feature tests must pass before the review.
  const g = await gate()
  if (!g) return { status: 'blocked', stage: 'tests', detail: 'the test run did not complete' }
  if (g.restored.length || g.testsExit !== 0 || g.suiteExit !== 0) {
    const tampered = g.restored.length ? `\nThese locked tests had been changed and were restored: ${g.restored.join(', ')}. Never touch them.` : ''
    last = { stage: 'tests', failures: g.failures, restored: g.restored }
    todo = `The unit and feature tests do not pass yet. Fix the code so that they do:\n${g.failures || 'the test run failed'}${tampered}`
    continue
  }

  const review = await reviewChange(
    round,
    `Investigation: ${INVESTIGATION}

Review the developer's fix of this bug. The change is everything that differs from commit ${base.head} (git diff and untracked files), leaving out files that were already modified before the run: ${base.dirty.join(', ') || 'none'}.
The unit and feature tests pass. They are locked: do not propose changing them.
Check that the fix removes the root cause rather than the symptom, everywhere it occurs; that it does what the spec, the designs and the confirmed points expect; that it breaks nothing else; and its security (input validation, authorization, secrets), performance and fit with the architecture and conventions.`,
    `Write ${REVIEW}: findings graded critical / warning / suggestion, each with the file, the problem and a concrete fix. Approve only when no critical or warning finding remains; suggestions alone do not block.`,
  )
  if (!review) return { status: 'blocked', stage: 'review', detail: 'the review did not complete' }
  const blocking = review.findings.filter((f) => f.severity !== 'suggestion')
  if (!review.approved || blocking.length) {
    last = { stage: 'review', findings: blocking }
    todo = `The teamlead's review (${REVIEW}) asks for these changes. Make them:\n${blocking.map((f) => `- [${f.severity}] ${f.file}: ${f.problem} Fix: ${f.fix}`).join('\n')}`
    continue
  }

  // The review approved. QA must have finished the test cases, with browser tests on or off.
  if (!scenarios) {
    scenarios = await scenariosReady
    if (!scenarios) return { status: 'blocked', stage: 'scenarios', detail: 'QA did not finish the scenarios' }
    if (scenarios.stop === 'questions') return { status: 'questions', stage: 'scenarios', questions: scenarios.questions }
    if (scenarios.stop) return { status: 'blocked', stage: 'scenarios', detail: scenarios.detail }
  }
  const caseIds = Array.from({ length: scenarios.scenarioCount }, (_, n) => `TC-${FEATURE_ID}-${String(n + 1).padStart(3, '0')}`)
  const finish = (notRun) => ({
    status: 'done',
    rounds: round,
    rootCause: inv.rootCause,
    tests: inv.bugTests,
    wroteTests: inv.wroteTests,
    testCommand: inv.testCommand,
    scenarios: { files: SCENARIO_FILES, count: scenarios.scenarioCount },
    browserTests: BROWSER,
    browserScope: BROWSER_SCOPE || undefined,
    notRun,
    review: review.summary,
    suggestions: review.findings.filter((f) => f.severity === 'suggestion'),
  })
  // Changes to the test cases by anyone but QA are undone before they are used; QA's own results are kept after.
  const restored = await restoreScenarios()
  if (restored && restored.exitCode !== 0) log('the test cases had been changed outside QA and were restored')
  if (!BROWSER) return finish(caseIds)

  // Browser tests on: QA runs its scenarios end to end.
  const e2e = (note) =>
    agent(
      `${CONTEXT}

The fix of this bug was approved in review. Run ${
        BROWSER_SCOPE
          ? `only the test cases in ${SCENARIOS} that the user chose with these words: "${BROWSER_SCOPE}". List the IDs of the others in skipped and do not run them`
          : `every test case in ${SCENARIOS} (there are ${scenarios.scenarioCount})`
      } against the running app and record the results, following your test case guide, ${TEST_GUIDE} ("Recording results"), with the cases file ${CASES} and the output base ${TEST_BASE}. Run them ${
        inv.hasUi ? "in a headless browser: the project's E2E runner (such as Playwright) or a browser tool you have" : 'through its API or CLI'
      }. Start the app with \`${inv.app.start}\` (${inv.app.url}; ${inv.app.notes}) and stop it when you are done.
Change no application code. Return the result of every case you ran, by its ID.${note ? `\n\n${note}` : ''}`,
      { label: `qa:e2e-${round}`, phase: 'Fix', agentType: 'levi-qa', schema: E2E },
    )
  const run = await e2e()
  if (!run) return { status: 'blocked', stage: 'e2e', detail: 'the E2E run did not complete' }
  await snapshotScenarios()
  const skipped = new Set(BROWSER_SCOPE ? (run.skipped || []).filter((id) => caseIds.includes(id)) : [])
  const failing = []
  for (const id of caseIds) {
    if (skipped.has(id)) continue
    const r = run.results.find((x) => x.id === id)
    if (!r || r.result !== 'PASS') failing.push(`${id}: ${r ? r.evidence : 'not run'}`)
  }
  if (!failing.length) return finish([...skipped])
  last = { stage: 'e2e', failing }
  todo = `QA ran the test cases in ${SCENARIOS} end to end after the review, and these failed. Fix the code so that they pass:\n${failing.join('\n')}`
}

return { status: 'stalled', rounds: MAX_ROUNDS, last }
