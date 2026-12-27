import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { numberOf } from '../plugins/crew/lib/util.mjs';
import { SPEC, approveAll, sh, tools, write } from './workspace.mjs';

const crew = path.resolve(import.meta.dirname, '../plugins/crew/bin/crew');

/** One repository on `main` with crew.config.json committed inside it, as a single code base has. */
function single({ numbering, commands } = {}) {
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'crew-')));
  sh(top, 'git init -q --bare origin.git -b main && git clone -q origin.git app 2>/dev/null');
  const r = path.join(top, 'app');
  sh(r, 'git config user.name Owner && git config user.email o@example.test && git checkout -q -B main');
  write(path.join(r, '.specify/memory/constitution.md'), '# Constitution\n');
  if (numbering) write(path.join(r, '.specify/init-options.json'), JSON.stringify({ feature_numbering: numbering }));
  write(path.join(r, commands ? '.claude/commands/speckit.specify.md' : '.claude/skills/speckit-specify/SKILL.md'), 'Specify\n');
  write(path.join(r, 'src/app.py'), 'print(1)\n');
  write(path.join(r, 'crew.config.json'), JSON.stringify({ repos: { app: { path: '.', base: 'main', checks: [{ name: 'tests', run: 'true' }], prUrl: 'https://github.com/acme/app/compare/{base}...{branch}?expand=1' } } }));
  sh(r, 'git add -A && git commit -qm init && git push -q origin main');
  return tools(r, top);
}

test('one repository with its config committed inside it', (t) => {
  const w = single(); t.after(w.clean);
  assert.doesNotMatch(w.crew('doctor').out, /FIX/);
  const worktree = path.join(path.dirname(w.root), 'app-001');
  assert.match(w.crew('start', 'Greeting page', '--repo', 'app').out, new RegExp(`Started app/001 \\(001-greeting-page\\) in ${worktree} `));
  w.type('/crew:go');
  assert.equal(sh(w.root, 'git status --porcelain'), '', 'the main checkout stays clean');
  assert.match(sh(worktree, `${crew} status`), /app\/001/);

  // Gates hold in the worktree, which is outside the folder of the config and has its own copy of it.
  const file = path.join(worktree, 'src/app.py');
  assert.match(w.edit(file, 'builder'), /not approved/);
  assert.match(w.tool('Write', { file_path: file }, { cwd: worktree, session_id: 'other' }), /not approved/);
  assert.match(w.edit(path.join(worktree, 'crew.config.json'), 'builder'), /sets the gates/);
  write(path.join(worktree, 'crew.config.json'), '{"repos":{}}');
  assert.match(w.tool('Write', { file_path: file }, { cwd: worktree, session_id: 'other' }), /not approved/);
  sh(worktree, 'git checkout -- crew.config.json');

  const u = 'app/001';
  approveAll(w, u);
  write(path.join(worktree, 'src/wait.py'), 'print(2)\n');
  assert.ok(w.crew('task', 'done', u, 'T001', 'T002', 'T003').ok);
  sh(worktree, 'git add -A && git commit -qm build');
  w.crew('check', u);
  for (const role of ['reviewer', 'tester']) w.stop(role, { unit: u, gate: 'code', commit: sh(worktree, 'git rev-parse HEAD'), verdict: 'pass', findings: [] });
  assert.match(w.crew('ship', u, '--dry-run').out, /https:\/\/github\.com\/acme\/app\/compare\/main\.\.\.feat\/001-greeting-page\?expand=1/);
});

test('a repository that numbers its features by time', (t) => {
  assert.deepEqual(['063-a', '1000-a', '20261227-101500-a'].map(numberOf), ['063', '1000', '20261227-101500']);
  const w = single({ numbering: 'timestamp' }); t.after(w.clean);
  const [, u] = w.crew('start', 'Greeting page', '--repo', 'app').out.match(/Started (app\/\d{8}-\d{6}) \(\d{8}-\d{6}-greeting-page\)/);
  const d = JSON.parse(w.crew('brief', u).out);
  write(path.join(d.featureDir, 'spec.md'), SPEC);
  sh(d.worktree, 'git add -A && git commit -qm spec');
  w.stop('critic', { unit: u, gate: 'spec', hash: w.next(u).hash, verdict: 'pass', findings: [] });
  assert.match(w.type('/crew:approve spec').hookSpecificOutput.additionalContext, new RegExp(`approved the spec of ${u}`));
  assert.match(sh(d.worktree, 'git log -1 --format=%s'), /^docs\(\d{8}-\d{6}\): approve the spec$/);
  assert.equal(w.next(u.split('/')[1]).step, 'plan');
});

test('an older Spec Kit, which installs commands instead of skills', (t) => {
  const w = single({ commands: true }); t.after(w.clean);
  assert.doesNotMatch(w.crew('doctor').out, /FIX/);
  w.crew('start', 'Greeting page', '--repo', 'app');
  const { speckit } = JSON.parse(w.crew('brief', 'app/001').out);
  assert.match(speckit.skills, /app-001\/\.claude\/commands$/);
  assert.match(speckit.layout, /speckit\.plan\.md/);
  assert.match(speckit.env, /SPECIFY_FEATURE=001-greeting-page /);
});
