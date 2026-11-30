#!/usr/bin/env node
// Small durable record for a Codex workflow. It records progress; it does not run agents.
import fs from 'node:fs';
import path from 'node:path';

const [command, file] = process.argv.slice(2);
function fail(message) { throw new Error(message); }
function read() {
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (state.version !== 1 || typeof state.usecase !== 'string' || !Array.isArray(state.history)) fail('invalid checkpoint');
  return state;
}
function input() { return JSON.parse(fs.readFileSync(0, 'utf8')); }
function write(state, exclusive = false) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (exclusive) return fs.writeFileSync(file, JSON.stringify(state, null, 2) + '\n', { flag: 'wx' });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(state, null, 2) + '\n', { flag: 'wx' });
  try { fs.renameSync(temp, file); } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}
try {
  if (!file) fail('usage: codex-checkpoint.mjs init|save|status <file>; JSON on stdin for init and save');
  if (command === 'init') {
    const data = input();
    if (typeof data.usecase !== 'string' || !data.usecase || typeof data.request !== 'string') fail('init requires usecase and request');
    const state = { version: 1, usecase: data.usecase, request: data.request, status: 'running', stage: 'intake', history: [], updatedAt: new Date().toISOString() };
    write(state, true);
    console.log(JSON.stringify(state));
  } else if (command === 'save') {
    const data = input();
    if (!['running', 'interrupted', 'blocked', 'waiting_user', 'complete'].includes(data.status) || typeof data.stage !== 'string' || typeof data.next !== 'string' || typeof data.summary !== 'string') fail('save requires status, stage, summary and next');
    const lock = `${file}.lock`;
    fs.mkdirSync(lock); // Fail closed on concurrent writes, including abandoned locks.
    try {
      const state = read();
      if (state.status === 'complete') fail('a completed run cannot be changed');
      state.status = data.status;
      state.stage = data.stage;
      state.next = data.next;
      state.summary = data.summary;
      state.updatedAt = new Date().toISOString();
      state.history.push({ status: data.status, stage: data.stage, summary: data.summary, next: data.next, at: state.updatedAt });
      write(state);
      console.log(JSON.stringify(state));
    } finally { fs.rmdirSync(lock); }
  } else if (command === 'status') console.log(JSON.stringify(read(), null, 2));
  else fail('unknown command');
} catch (error) { console.error(error.message); process.exitCode = 2; }
