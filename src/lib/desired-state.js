const fs = require('fs');
const path = require('path');
const { ROUTER_NAME, skillName } = require('./usecases');
const { SKILL_DIR, AGENT_DIR, renderAgent } = require('./tools');
const { joinSections } = require('./agents');
const { withRoleSkills } = require('./role-skills');
const { setField } = require('./frontmatter');
const { renderRouter } = require('./router');

const QUOTA_CHECK = path.join(__dirname, '..', 'runtime', 'quota-check.mjs');
const CODEX_CHECKPOINT = path.join(__dirname, '..', 'runtime', 'codex-checkpoint.mjs');

// Group keys say which part of the kit a file belongs to; they decide where its hash is
// recorded in .levi.json.
const usecaseGroup = (id) => `usecase:${id}`;

// Relative posix paths of every file under `dir`, leaving out the top-level agents/ folder
// (those become subagent files elsewhere).
function walk(dir, skipAgents, base = '') {
  return fs.readdirSync(path.join(dir, base), { withFileTypes: true }).flatMap((entry) => {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return skipAgents && !base && entry.name === 'agents' ? [] : walk(dir, skipAgents, rel);
    return [rel];
  });
}

function put(out, rel, content, group) {
  out.set(rel, { content: Buffer.from(content), group });
}

// Every levi skill runs only when the user invokes it, which the frontmatter flag enforces.
function addSkill(out, usecase, runRules) {
  const root = path.posix.join(SKILL_DIR, skillName(usecase.id));
  for (const rel of walk(usecase.dir, true)) {
    let content = fs.readFileSync(path.join(usecase.dir, rel));
    if (rel === 'SKILL.md') content = joinSections(setField(content.toString('utf8'), 'disable-model-invocation', 'true'), runRules);
    put(out, path.posix.join(root, rel), content, usecaseGroup(usecase.id));
  }
  // The quota guard in the run rules calls this helper.
  put(out, path.posix.join(root, 'scripts/quota-check.mjs'), fs.readFileSync(QUOTA_CHECK), usecaseGroup(usecase.id));
}

// `prepare` adapts an agent before it is rendered (team agents get their role skills).
function addAgents(out, agents, group, prepare = (agent) => agent) {
  for (const agent of agents) put(out, path.posix.join(AGENT_DIR, `${agent.name}.md`), renderAgent(prepare(agent)), group);
}

// The `levi` entry point is generated from whatever usecases are installed.
function addRouter(out, usecases, team) {
  if (!usecases.length) return;
  put(out, path.posix.join(SKILL_DIR, ROUTER_NAME, 'SKILL.md'), renderRouter(SKILL_DIR, usecases, team), 'router');
}

// `ids` plus every usecase they require, directly or not, each once.
function withRequired(byId, ids) {
  const all = [];
  const visit = (id) => {
    if (all.includes(id)) return;
    all.push(id);
    if (byId.has(id)) byId.get(id).requires.forEach(visit);
  };
  ids.forEach(visit);
  return all;
}

// The files a clean install of `ids` (and what they require) would contain: Map of
// project-relative path to { content, group }. Nothing is written here. Usecases that are a team
// role's skill are always installed, since the team always is and its agents rely on them.
function build(kit, ids, targets = ['claude']) {
  const byId = new Map(kit.usecases.map((u) => [u.id, u]));
  const out = new Map();
  const missing = [];
  const present = [];
  const roleSkills = kit.usecases.filter((u) => u.skill).map((u) => u.id);
  for (const id of withRequired(byId, [...ids, ...roleSkills])) {
    if (!byId.has(id)) {
      missing.push(id);
      continue;
    }
    const usecase = byId.get(id);
    present.push(usecase);
    if (targets.includes('claude')) {
      addSkill(out, usecase, kit.runRules);
      addAgents(out, usecase.agents, usecaseGroup(id));
    }
    if (targets.includes('codex')) {
      const root = `.agents/skills/${skillName(id)}`;
      for (const rel of walk(usecase.dir, true)) {
        if (rel === 'workflow.js') continue; // Claude's Workflow runtime is not used by Codex.
        let content = fs.readFileSync(path.join(usecase.dir, rel));
        if (rel === 'SKILL.md') {
          let skill = content.toString('utf8');
          skill = skill.replace('On Claude Code the implementation runs as a Workflow of independent subagents. ', '');
          skill = skill.replace(/   - \*With a Workflow tool \(Claude Code\):\*[\s\S]*?   - \*Without a Workflow tool:\* /, '   - ');
          skill = skill.replace(/Continue in the same session with `resumeFromRunId` and a higher `maxRounds`\./g, 'Continue from the saved work folder and increase the round limit.');
          skill = skill.replace(/Claude Code runs `workflow\.js`\./g, 'Run the documented steps with fresh Codex subagents.');
          skill = skill.replace(/The steps (?:the Workflow|`workflow\.js`) runs, and the ones you run when there is no Workflow tool\./g, 'Run the following steps in order.');
          skill = skill.replaceAll('model `opus` and effort `high`', '`"reasoning_effort": "high"` and `"fork_turns": "none"` on `spawn_agent`');
          skill = skill.replace('default model and effort of `levi-designer` (set in its agent file) are', 'default reasoning effort in the `levi-designer` agent file is');
          skill = skill.replaceAll('Model and effort', 'Reasoning effort').replaceAll(/model (?:and|or) effort/g, 'reasoning effort');
          const rules = kit.runRules.split('### Quota guard')[0]
            .replace('among the opening answers of the handoff report', 'in the checkpoint summary for the opening round');
          const runFolder = id === 'code-review'
            ? 'a unique directory in the operating system temporary directory, outside the project'
            : 'a unique run folder docs/levi-runs/<slug>-<unique-id>/';
          content = joinSections(skill, rules, '### Codex checkpoint and recovery',
            `Before doing work, create ${runFolder} and use scripts/codex-checkpoint.mjs from this skill directory. Prepare a JSON file with {"usecase":"${id}","request":"<user request>"}, then run \`node <skill-dir>/scripts/codex-checkpoint.mjs init <run-folder>/checkpoint.json < <json-file>\`. Do not include secrets. Record the checkpoint path for the user.`,
            'Before starting each numbered stage, and after each stage or build/review round, prepare JSON with status (running, interrupted, blocked, waiting_user, or complete), stage, summary, and next (the exact next action, including artifact and lock paths), then run `node <skill-dir>/scripts/codex-checkpoint.mjs save <run-folder>/checkpoint.json < <json-file>`. Never mark a stage complete before validating its artifacts. Preserve work, test locks and checkpoint when interrupted, blocked or waiting.',
            'As soon as the user answers the opening questions, save the non-secret answers and the work folder path in the checkpoint summary. For a usecase with browser tests, also record the choice and any scope in `docs/levi/<slug>/choices/user-browser-tests.md` at that point.',
            'On resume, read the checkpoint history, the work folder and the entries in `docs/levi/<slug>/choices/` for this run when present. Use `user-browser-tests.md` to restore `browserTests` and the exact wording of any `browserScope`. Reuse the opening answers without asking those questions again. Check the current git state, verify the locked tests before making changes, and continue at the recorded action without repeating completed stages. If the state is ambiguous, report it and ask rather than guessing.',
            'Only mark complete after all gates and reports succeed. Remove temporary JSON input files and keep the checkpoint. If required subagents or tools are unavailable, record blocked and report it.');
        }
        if (rel === 'SKILL.md') content += '\nA running stage is not evidence that its subagent completed. On resume, first establish that the previous coordinator is no longer active. If an earlier run stopped with status running, record status interrupted; report that the cause is unknown unless there is direct evidence. Check whether every required artifact exists and was validated. If not, rerun that stage with the appropriate fresh subagent before advancing, while preserving existing user files and test locks. Never infer success from a scheduled next action. Before dispatching a subagent, checkpoint that the stage is in progress and name the subagent and its expected artifacts; only checkpoint the next stage after it finishes and its results are validated. While waiting, check the agent status with the available collaboration tools, distinguish still running from failed, and report meaningful progress. If an agent fails or cannot complete, save the error and the recovery action as blocked; do not assume success. Never start a second coordinator while the original is still active.\n';
        if (rel === 'SKILL.md') content += '\nWhen cleaning up workflow-owned binary files such as XLSX snapshots, use a filesystem command appropriate for the platform; text patch tools cannot delete binary files. Delete only paths the workflow owns and only after the relevant gates have passed.\n';
        put(out, `${root}/${rel}`, content, usecaseGroup(id));
      }
      put(out, `${root}/agents/openai.yaml`, 'policy:\n  allow_implicit_invocation: false\n', usecaseGroup(id));
      put(out, `${root}/scripts/codex-checkpoint.mjs`, fs.readFileSync(CODEX_CHECKPOINT), usecaseGroup(id));
      for (const agent of usecase.agents) put(out, `.codex/agents/${agent.name}.toml`, codexAgent(agent), usecaseGroup(id));
    }
  }
  if (targets.includes('claude')) {
    addRouter(out, present, kit.team);
    addAgents(out, kit.team, 'team', (agent) => withRoleSkills(agent, present, SKILL_DIR));
  }
  if (targets.includes('codex')) {
    if (present.length) {
      const router = renderRouter('.agents/skills', present, kit.team)
        .replaceAll('/levi-<usecase>', '$levi-<usecase>')
        .replace('## Steps\n', `## Resume\n\nWhen the user asks to resume a levi run, locate its checkpoint under docs/levi-runs/ or use the checkpoint path supplied by the user. If several incomplete runs match, ask which one; do not guess. Read the checkpoint and select the usecase named in it. Read that skill and follow its Codex checkpoint and recovery instructions. Do not start a new run or perform intake again. If the checkpoint is complete, say so and stop. Code-review checkpoints are outside the project; require the user to supply their path.\n\n## Steps\n`);
      put(out, '.agents/skills/levi/SKILL.md', router, 'router');
      put(out, '.agents/skills/levi/agents/openai.yaml', 'policy:\n  allow_implicit_invocation: false\n', 'router');
    }
    for (const agent of kit.team) put(out, `.codex/agents/${agent.name}.toml`, codexAgent(withRoleSkills(agent, present, '.agents/skills')), 'team');
  }
  return { files: out, missing, ids: present.map((u) => u.id) };
}

function codexAgent(agent) {
  const fields = [
    `name = ${JSON.stringify(agent.name)}`,
    `description = ${JSON.stringify(`${agent.description} Only use when a levi workflow delegates to this agent.`)}`,
  ];
  if (agent.effort) fields.push(`model_reasoning_effort = "${agent.effort === 'max' ? 'xhigh' : agent.effort}"`);
  fields.push(`developer_instructions = ${JSON.stringify(agent.body.trim())}`);
  return fields.join('\n') + '\n';
}

module.exports = { build, usecaseGroup };
