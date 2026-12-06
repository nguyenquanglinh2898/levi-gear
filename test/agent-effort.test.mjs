import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { init } = require('../src/commands/init');
const { readAgent } = require('../src/lib/agents');

// The team defaults: agent -> [Claude model, effort].
const TEAM = {
  pm: ['opus', 'xhigh'],
  teamlead: ['opus', 'xhigh'],
  developer: ['opus', 'high'],
  designer: ['sonnet', 'medium'],
  qa: ['sonnet', 'medium'],
};

function install(targets) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'levi-effort-'));
  const log = console.log;
  console.log = () => {};
  try {
    init(dir, ['--tools', targets, 'create-feature', 'fix-bug']);
  } finally {
    console.log = log;
  }
  return dir;
}

test('Claude agents get the model and effort of the team table', () => {
  const dir = install('claude');
  try {
    for (const [role, [model, effort]] of Object.entries(TEAM)) {
      const text = fs.readFileSync(path.join(dir, `.claude/agents/levi-${role}.md`), 'utf8');
      const front = text.split('---')[1];
      assert.match(front, new RegExp(`^model: ${model}$`, 'm'), role);
      assert.match(front, new RegExp(`^effort: ${effort}$`, 'm'), role);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an unknown effort in an agent file is rejected', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'levi-effort-bad-'));
  try {
    const file = path.join(dir, 'x.md');
    fs.writeFileSync(file, '---\nname: levi-x\ndescription: d\neffort: huge\n---\nbody\n');
    assert.throws(() => readAgent(file, 'x.md', 'levi-x', null), /unknown effort "huge"/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Codex installs agent efforts, per-call overrides and optional browser tests', () => {
  const dir = install('codex');
  try {
    for (const [role, [, effort]] of Object.entries(TEAM)) {
      const text = fs.readFileSync(path.join(dir, `.codex/agents/levi-${role}.toml`), 'utf8');
      assert.match(text, new RegExp(`^model_reasoning_effort = "${effort}"$`, 'm'), role);
      assert.doesNotMatch(text, /^\s*model\s*=/m, role);
    }

    const skills = path.join(dir, '.agents/skills');
    for (const name of fs.readdirSync(skills)) {
      const text = fs.readFileSync(path.join(skills, name, 'SKILL.md'), 'utf8');
      assert.doesNotMatch(text, /\b(?:opus|sonnet|haiku)\b/i, name);
      if (name !== 'levi') assert.match(text, /^### Browser tests are optional, asked once$/m, name);
      if (['levi-create-feature', 'levi-fix-bug', 'levi-generate-test-scenarios', 'levi-design'].includes(name)) {
        assert.match(text, /"reasoning_effort": "high"/, name);
        assert.match(text, /"fork_turns": "none"/, name);
      }
      if (name === 'levi-create-feature' || name === 'levi-fix-bug') {
        assert.match(text, /the whole suite \(without the tests that open a browser, unless browser tests are on\)/, name);
        assert.match(text, /\*E2E\*[^\n]*only when browser tests are on/i, name);
        assert.match(text, /Browser tests off:\* skip this step/i, name);
        const recovery = text.split('### Codex checkpoint and recovery')[1];
        assert.match(recovery, /On resume[^\n]*docs\/levi\/<slug>\/choices\//, name);
        assert.match(recovery, /user-browser-tests\.md` to restore `browserTests`[^\n]*`browserScope`/, name);
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
