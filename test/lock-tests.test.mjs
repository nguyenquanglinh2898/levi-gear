import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';

test('lock verifies and restores binary test scenarios byte for byte', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'levi-lock-'));
  const script = path.resolve('usecases/create-feature/scripts/lock-tests.mjs');
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8' });
  try {
    fs.writeFileSync(path.join(dir, 'cases.xlsx'), Buffer.from([0xff, 0x00, 0x61]));
    assert.equal(run('lock', 'snapshot', 'cases.xlsx').status, 0);
    fs.writeFileSync(path.join(dir, 'cases.xlsx'), Buffer.from([0xfe, 0x00, 0x61]));
    assert.equal(run('verify', 'snapshot').status, 1);
    assert.deepEqual(fs.readFileSync(path.join(dir, 'cases.xlsx')), Buffer.from([0xff, 0x00, 0x61]));
    assert.equal(run('verify', 'snapshot').status, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('legacy snapshots are moved out of discovery and retain their recorded hash', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'levi-legacy-lock-'));
  const script = path.resolve('usecases/create-feature/scripts/lock-tests.mjs');
  try {
    const snapshot = path.join(dir, 'locked/files/example.test.js');
    fs.mkdirSync(path.dirname(snapshot), { recursive: true });
    fs.writeFileSync(snapshot, 'original\n');
    fs.writeFileSync(path.join(dir, 'example.test.js'), 'changed\n');
    const hash = crypto.createHash('sha256').update('original\n').digest('hex');
    fs.writeFileSync(path.join(dir, 'locked/manifest.json'), JSON.stringify({ files: { 'example.test.js': hash } }));
    const result = spawnSync(process.execPath, [script, 'verify', 'locked'], { cwd: dir, encoding: 'utf8' });
    assert.equal(result.status, 1, result.stderr);
    assert.equal(fs.readFileSync(path.join(dir, 'example.test.js'), 'utf8'), 'original\n');
    assert.ok(fs.existsSync(`${snapshot}.levi-snapshot`));
    assert.equal(fs.existsSync(snapshot), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a corrupted snapshot is never restored over a user file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'levi-corrupt-lock-'));
  const script = path.resolve('usecases/create-feature/scripts/lock-tests.mjs');
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8' });
  try {
    fs.writeFileSync(path.join(dir, 'example.test.js'), 'original\n');
    assert.equal(run('lock', 'locked', 'example.test.js').status, 0);
    fs.writeFileSync(path.join(dir, 'locked/files/example.test.js.levi-snapshot'), 'corrupted\n');
    fs.writeFileSync(path.join(dir, 'example.test.js'), 'user change\n');
    const result = run('verify', 'locked');
    assert.equal(result.status, 2);
    assert.match(result.stderr, /snapshot corrupted/);
    assert.equal(fs.readFileSync(path.join(dir, 'example.test.js'), 'utf8'), 'user change\n');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('snapshot copies are not discovered as Node tests', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'levi-discovery-'));
  const script = path.resolve('usecases/create-feature/scripts/lock-tests.mjs');
  try {
    fs.writeFileSync(path.join(dir, 'passing.test.js'), "if (__filename.includes('locked')) throw new Error('snapshot was executed');\n");
    const lock = spawnSync(process.execPath, [script, 'lock', 'docs/levi/run/locked', 'passing.test.js'], { cwd: dir, encoding: 'utf8' });
    assert.equal(lock.status, 0, lock.stderr);
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const suite = spawnSync(process.execPath, ['--test'], { cwd: dir, encoding: 'utf8', env });
    assert.equal(suite.status, 0, suite.stderr);
    const copy = path.join(dir, 'docs/levi/run/locked/files/passing.test.js.levi-snapshot');
    assert.ok(fs.existsSync(copy));
    fs.renameSync(copy, copy.replace(/\.levi-snapshot$/, ''));
    const oldSuite = spawnSync(process.execPath, ['--test'], { cwd: dir, encoding: 'utf8', env });
    assert.notEqual(oldSuite.status, 0, 'the old snapshot name is discovered and executed');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
