#!/usr/bin/env node
// Locks the tests and test scenarios of a feature, so that nobody can change them to make them pass.
//
//   node lock-tests.mjs lock <snapshot-dir> <path>...   copy the files (folders are walked) and record their hashes
//   node lock-tests.mjs verify <snapshot-dir>           restore every locked file that was changed or deleted
//
// Run from the project root; paths are relative to it. `verify` prints JSON and exits 1 when it had to restore
// something. In Markdown files the `- **Status:**` and `- **Evidence:**` lines are left out of the hash: QA fills
// them in when it runs the scenarios, and that is not a change to the scenario.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const RESULT_LINE = /^\s*- \*\*(Status|Evidence):\*\*.*$/gm;

function hash(file, legacy = false, logicalPath = file) {
  const bytes = fs.readFileSync(file);
  if (!legacy && !logicalPath.endsWith('.md')) return crypto.createHash('sha256').update(bytes).digest('hex');
  let text = bytes.toString('utf8').replace(/\r\n/g, '\n');
  if (logicalPath.endsWith('.md')) text = text.replace(RESULT_LINE, '');
  return crypto.createHash('sha256').update(text).digest('hex');
}

function walk(p) {
  if (!fs.existsSync(p)) throw new Error(`not found: ${p}`);
  if (!fs.statSync(p).isDirectory()) return [p];
  return fs.readdirSync(p).flatMap((name) => walk(path.join(p, name)));
}

function lock(dir, paths) {
  if (!paths.length) throw new Error('nothing to lock');
  const files = {};
  for (const file of [...new Set(paths.flatMap(walk))].map((f) => path.normalize(f))) {
    // Keep snapshots out of test discovery (for example Node's **/*.test.js).
    const copy = path.join(dir, 'files', `${file}.levi-snapshot`);
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    fs.copyFileSync(file, copy);
    files[file] = hash(file);
  }
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ version: 2, files }, null, 2) + '\n');
  console.log(JSON.stringify({ locked: Object.keys(files) }, null, 2));
}

function verify(dir) {
  const { files, version } = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const restored = [];
  for (const [file, expected] of Object.entries(files)) {
    const snapshot = path.join(dir, 'files', `${file}.levi-snapshot`);
    const legacy = path.join(dir, 'files', file);
    // Move old snapshots out of test discovery even when the original is intact.
    if (!fs.existsSync(snapshot) && fs.existsSync(legacy) && fs.statSync(legacy).isFile()) fs.renameSync(legacy, snapshot);
    if (!fs.existsSync(snapshot)) throw new Error(`snapshot missing: ${file}`);
    const currentSnapshotHash = hash(snapshot, false, file);
    const oldHash = version !== 2 && currentSnapshotHash !== expected;
    if (currentSnapshotHash !== expected && (!oldHash || hash(snapshot, true, file) !== expected)) {
      throw new Error(`snapshot corrupted: ${file}`);
    }
    if (fs.existsSync(file) && hash(file, oldHash) === expected) continue;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(snapshot, file);
    restored.push(file);
  }
  console.log(JSON.stringify({ intact: restored.length === 0, restored, checked: Object.keys(files).length }, null, 2));
  if (restored.length) process.exitCode = 1;
}

const [cmd, dir, ...rest] = process.argv.slice(2);
try {
  if (cmd === 'lock' && dir) lock(dir, rest);
  else if (cmd === 'verify' && dir) verify(dir);
  else {
    console.error('usage: lock-tests.mjs lock <snapshot-dir> <path>... | verify <snapshot-dir>');
    process.exitCode = 2;
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 2;
}
