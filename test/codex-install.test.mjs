import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { init } = require('../src/commands/init');
const { update } = require('../src/commands/update');
const config = require('../src/lib/config');

test('Codex installs all workflows and preserves customized files on update', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'levi-codex-'));
  const log = console.log; console.log = () => {};
  try {
    init(dir, ['--tools', 'codex']);
    assert.deepEqual(config.read(dir).targets, ['codex']);
    for (const id of ['brainstorming', 'spec-writing', 'design', 'code-review', 'generate-test-scenarios', 'create-feature', 'fix-bug']) {
      const root = path.join(dir, '.agents/skills', `levi-${id}`);
      assert.ok(fs.existsSync(path.join(root, 'SKILL.md')));
      assert.match(fs.readFileSync(path.join(root, 'agents/openai.yaml'), 'utf8'), /allow_implicit_invocation: false/);
      const text = fs.readFileSync(path.join(root, 'SKILL.md'), 'utf8');
      assert.doesNotMatch(text, /CronCreate|resumeFromRunId|With a Workflow tool/);
    }
    assert.ok(fs.existsSync(path.join(dir, '.codex/agents/levi-qa.toml')));
    assert.match(fs.readFileSync(path.join(dir, '.agents/skills/levi/SKILL.md'), 'utf8'), /## Resume/);
    assert.match(fs.readFileSync(path.join(dir, '.agents/skills/levi-code-review/SKILL.md'), 'utf8'), /temporary directory, outside the project/);
    const file = path.join(dir, '.agents/skills/levi-design/SKILL.md');
    fs.appendFileSync(file, '\nCustom instruction\n');
    update(dir);
    assert.match(fs.readFileSync(file, 'utf8'), /Custom instruction/);
    assert.deepEqual(config.read(dir).targets, ['codex']);
  } finally { console.log = log; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('adding Codex to an existing Claude install keeps both targets and customizations', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'levi-both-'));
  const log = console.log; console.log = () => {};
  try {
    init(dir, ['brainstorming']);
    const claude = path.join(dir, '.claude/skills/levi-brainstorming/SKILL.md');
    fs.appendFileSync(claude, '\nCustom Claude instructions\n');
    init(dir, ['--tools', 'codex', 'brainstorming']);
    assert.deepEqual(config.read(dir).targets, ['claude', 'codex']);
    assert.match(fs.readFileSync(claude, 'utf8'), /Custom Claude instructions/);
    assert.ok(fs.existsSync(path.join(dir, '.agents/skills/levi-brainstorming/SKILL.md')));
    update(dir);
    assert.match(fs.readFileSync(claude, 'utf8'), /Custom Claude instructions/);
    assert.ok(fs.existsSync(path.join(dir, '.agents/skills/levi-brainstorming/SKILL.md')));
  } finally { console.log = log; fs.rmSync(dir, { recursive: true, force: true }); }
});
