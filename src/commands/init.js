const config = require('../lib/config');
const { sync } = require('../lib/sync');
const { printReport } = require('../lib/report');
const { listUsecases, kitVersion } = require('../lib/usecases');
const { INVOCATION_HELP } = require('../lib/tools');

function init(projectDir, argv) {
  const stored = config.read(projectDir);
  const existing = stored || { usecases: {}, router: { files: {} }, team: { files: {} } };
  let selected;
  const args = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--tools' || arg.startsWith('--tools=')) {
      if (selected) throw new Error('--tools may only be specified once');
      const value = arg === '--tools' ? argv[++i] : arg.slice(8);
      if (!value) throw new Error('--tools requires claude, codex, or claude,codex');
      selected = value.split(',');
      if (selected.some((x) => !['claude', 'codex'].includes(x))) throw new Error('Unknown tool; choose claude or codex');
    } else if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`);
    else args.push(arg);
  }
  const targets = [...new Set([...(stored ? existing.targets || ['claude'] : []), ...(selected || (existing.targets || ['claude']))])];
  const wanted = args.length ? args : listUsecases().map((u) => u.id);
  const ids = [...new Set([...Object.keys(existing.usecases), ...wanted])];
  const result = sync(projectDir, ids, { ...existing, targets });
  config.write(projectDir, { version: kitVersion(), targets, usecases: result.usecases, router: result.router, team: result.team });
  console.log(`Installed ${Object.keys(result.usecases).length} usecase(s) for ${targets.join(', ')}`);
  for (const id of Object.keys(result.usecases)) console.log(`  - ${id}`);
  printReport(result.actions);
  if (Object.keys(result.usecases).length) console.log(`\nInvoke with:\n${targets.includes('claude') ? INVOCATION_HELP + '\n' : ''}${targets.includes('codex') ? '  $levi <request>    $levi-<usecase> <request>' : ''}`);
  if (result.missing.length) {
    console.error(`Not found in kit: ${result.missing.join(', ')}`);
    process.exitCode = 1;
  }
}

module.exports = { init };
