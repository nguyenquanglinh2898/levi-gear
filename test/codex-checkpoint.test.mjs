import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

test('checkpoint survives restart, rejects duplicates and retains blocked state', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'levi-checkpoint-'));
  const file = path.join(dir, 'run', 'checkpoint.json');
  const script = path.resolve('src/runtime/codex-checkpoint.mjs');
  const run = (cmd, data) => spawnSync(process.execPath, [script, cmd, file], { input: data && JSON.stringify(data), encoding: 'utf8' });
  try {
    assert.equal(run('init', { usecase: 'fix-bug', request: 'Fix crash' }).status, 0);
    assert.notEqual(run('init', { usecase: 'fix-bug', request: 'Fix crash' }).status, 0);
    assert.equal(run('save', { status: 'blocked', stage: 'tests', summary: 'Missing service', next: 'Start service' }).status, 0);
    const saved = JSON.parse(run('status').stdout);
    assert.equal(saved.status, 'blocked');
    assert.equal(saved.next, 'Start service');
    assert.equal(run('save', { status: 'interrupted', stage: 'tests', summary: 'Cause unknown', next: 'Inspect test run' }).status, 0);
    assert.equal(JSON.parse(run('status').stdout).status, 'interrupted');
    fs.mkdirSync(`${file}.lock`);
    assert.notEqual(run('save', { status: 'running', stage: 'tests', summary: 'Retry', next: 'Run tests' }).status, 0);
    fs.rmdirSync(`${file}.lock`);
    assert.equal(run('save', { status: 'complete', stage: 'report', summary: 'Done', next: 'none' }).status, 0);
    assert.notEqual(run('save', { status: 'running', stage: 'tests', summary: 'Retry', next: 'Run tests' }).status, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
