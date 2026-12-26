import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { SPEC, TASKS, approveAll, sh, workspace, write } from './workspace.mjs';

const commitOf = (d) => sh(d.worktree, 'git rev-parse HEAD');
const build = (w, unit, d) => {
  write(path.join(d.worktree, 'src/wait.js'), 'export const wait = 1;\n');
  assert.ok(w.crew('task', 'done', unit, 'T001', 'T002', 'T003').ok);
  sh(d.worktree, 'git add -A && git commit -qm build');
};
const pass = (w, unit, d, role) => w.stop(role, { unit, gate: 'code', commit: commitOf(d), verdict: 'pass', findings: [] });

test('a feature goes from idea to merge, one step at a time', (t) => {
  const w = workspace(); t.after(w.clean);
  assert.match(w.crew('start', 'Unit waiting list', '--repo', 'Api').out, /Started Api\/008 \(008-unit-waiting-list\)/);
  const u = 'Api/008';
  assert.equal(w.next(u).step, 'specify');
  const d = JSON.parse(w.crew('brief', u).out);

  write(path.join(d.featureDir, 'spec.md'), `${SPEC}- FR-002 [NEEDS CLARIFICATION: how many places?]\n`);
  assert.deepEqual(w.next(u).questions, ['how many places?']);
  write(path.join(d.featureDir, 'spec.md'), SPEC);
  assert.deepEqual([w.next(u).step, w.next(u).who], ['commit', 'analyst']);
  sh(d.worktree, 'git add -A && git commit -qm draft');
  assert.equal(w.next(u).step, 'critique-spec');

  approveAll(w, u);
  assert.deepEqual([w.next(u).step, w.next(u).phase], ['build', 'Phase 1: Setup']);
  build(w, u, d);
  assert.equal(w.next(u).step, 'check');
  assert.ok(w.crew('check', u, '--stage', 'phase').ok);
  assert.deepEqual(w.next(u).roles, ['reviewer', 'tester']);
  pass(w, u, d, 'reviewer');
  assert.deepEqual(w.next(u).roles, ['tester']);
  pass(w, u, d, 'tester');
  assert.match(w.next(u).command, /--stage ship/);
  assert.match(w.crew('ship', u).out, /not ready to ship/);
  assert.ok(w.crew('check', u, '--stage', 'ship').ok);

  const shipped = w.crew('ship', u);
  assert.match(shipped.out, /https:\/\/host\/pr\?s=feat%2F008-unit-waiting-list&t=dev/);
  assert.match(shipped.out, /Spec approved by Owner/);
  assert.equal(w.next(u).step, 'merge');
  sh(path.join(w.root, 'Api'), 'git merge -q --no-ff -m merge feat/008-unit-waiting-list && git push -q origin dev');
  assert.equal(w.next(u).step, 'done');
});

test('a second repository waits for the first: its plan, then its merge', (t) => {
  const w = workspace(); t.after(w.clean);
  w.crew('start', 'wait', '--repo', 'Api,Web');
  assert.equal(w.next('Web/008').step, 'wait');
  approveAll(w, 'Api/008');
  assert.equal(w.next('Web/008').step, 'specify');
  approveAll(w, 'Web/008');
  assert.match(w.next('Web/008').text, /Api\/008 to merge/);
});

test('security reviews only the changes that touch its files', (t) => {
  const w = workspace({ repos: { Api: { reviews: [{ role: 'reviewer' }, { role: 'security', when: ['src/auth/**'] }] } } }); t.after(w.clean);
  w.crew('start', 'wait', '--repo', 'Api');
  const d = approveAll(w, 'Api/008');
  build(w, 'Api/008', d); w.crew('check', 'Api/008');
  assert.deepEqual(w.next('Api/008').roles, ['reviewer']);
  write(path.join(d.worktree, 'src/auth/key.js'), '1\n');
  sh(d.worktree, 'git add -A && git commit -qm auth'); w.crew('check', 'Api/008');
  assert.deepEqual(w.next('Api/008').roles, ['reviewer', 'security']);
});

test('a deferred task needs a reason and is shown in the pull request', (t) => {
  const w = workspace(); t.after(w.clean);
  w.crew('start', 'wait', '--repo', 'Api');
  const d = approveAll(w, 'Api/008', { tasks: `${TASKS}- [ ] T004 Try it on the live site\n` });
  build(w, 'Api/008', d);
  assert.match(w.crew('task', 'defer', 'Api/008', 'T004').out, /Give a reason/);
  assert.ok(w.crew('task', 'defer', 'Api/008', 'T004', '--reason', 'needs dev').ok);
  assert.equal(sh(d.worktree, 'git status --porcelain'), '');
  w.crew('check', 'Api/008'); pass(w, 'Api/008', d, 'reviewer'); pass(w, 'Api/008', d, 'tester');
  assert.match(w.crew('ship', 'Api/008', '--dry-run').out, /Left for later[\s\S]*T004 Try it on the live site: needs dev/);
  assert.equal(sh(w.root, 'git -C origins/Api.git branch --list "feat/*"'), '');
});

test('a finished phase is committed and green before the next one starts', (t) => {
  const w = workspace(); t.after(w.clean);
  w.crew('start', 'wait', '--repo', 'Api');
  const u = 'Api/008';
  const d = approveAll(w, u);
  write(path.join(d.worktree, 'src/broken.js'), '');
  w.crew('task', 'done', u, 'T001');
  assert.equal(w.next(u).step, 'commit');
  sh(d.worktree, 'git add -A && git commit -qm phase1');
  assert.equal(w.next(u).step, 'check');
  w.crew('check', u, '--stage', 'phase');
  assert.equal(w.next(u).step, 'fix-checks');
  sh(d.worktree, 'git rm -q src/broken.js && git commit -qm fix');
  w.crew('check', u, '--stage', 'phase');
  assert.deepEqual([w.next(u).step, w.next(u).phase], ['build', 'Phase 2: Waiting list']);
});

for (const [how, merge] of [
  ['squash', 'git merge -q --squash feat/008-wait && git commit -qm squashed'],
  ['rebase', 'echo 1 > other.txt && git add -A && git commit -qm other && git cherry-pick dev~1..feat/008-wait >/dev/null'],
]) test(`a ${how} merge counts as merged, and the next repository goes on`, (t) => {
  const w = workspace(); t.after(w.clean);
  w.crew('start', 'wait', '--repo', 'Api,Web');
  const d = approveAll(w, 'Api/008');
  approveAll(w, 'Web/008');
  build(w, 'Api/008', d); w.crew('check', 'Api/008'); pass(w, 'Api/008', d, 'reviewer'); pass(w, 'Api/008', d, 'tester');
  assert.ok(w.crew('ship', 'Api/008').ok);
  assert.equal(w.next('Web/008').step, 'wait');
  sh(path.join(w.root, 'Api'), `${merge} && git push -q origin dev`);
  assert.equal(w.next('Api/008').step, 'done');
  assert.equal(w.next('Web/008').step, 'build');
});

test('a branch that no longer merges goes back to the builder, also after it was pushed', (t) => {
  const w = workspace(); t.after(w.clean);
  w.crew('start', 'wait', '--repo', 'Api');
  const u = 'Api/008';
  const d = approveAll(w, u);
  write(path.join(d.worktree, 'src/app.js'), 'export const x = 2;\n');
  build(w, u, d); w.crew('check', u); pass(w, u, d, 'reviewer'); pass(w, u, d, 'tester');
  assert.ok(w.crew('ship', u).ok);
  const main = path.join(w.root, 'Api');
  write(path.join(main, 'src/app.js'), 'export const x = 3;\n');
  sh(main, 'git commit -qam other && git push -q origin dev');
  assert.deepEqual([w.next(u).step, w.next(u).files], ['sync', ['src/app.js']]);
  sh(d.worktree, 'git merge -q -X ours origin/dev -m sync');
  assert.equal(w.next(u).step, 'check');
});

test('the next number counts what others have pushed since the last fetch', (t) => {
  const w = workspace(); t.after(w.clean);
  sh(w.root, 'git clone -q origins/Web.git other 2>/dev/null && cd other && git checkout -q -b feat/008-theirs && git push -q origin feat/008-theirs');
  assert.match(w.crew('start', 'mine', '--repo', 'Api').out, /Started Api\/009/);
});

test('a setup command that fails says so, without a stack trace', (t) => {
  const w = workspace({ repos: { Api: { setup: ['exit 3'] } } }); t.after(w.clean);
  const r = w.crew('start', 'wait', '--repo', 'Api');
  assert.equal(r.ok, false);
  assert.match(r.out, /setup failed at: exit 3/);
  assert.doesNotMatch(r.out, /node:internal/);
});

test('an existing worktree can be adopted, the shared checkout cannot', (t) => {
  const w = workspace(); t.after(w.clean);
  sh(path.join(w.root, 'Api'), 'git worktree add -q -b docs/007-old ../Api-007');
  assert.match(w.crew('start', '7', '--repo', 'Api', '--adopt', 'Api').out, /shared checkout/);
  assert.match(w.crew('start', '7', '--repo', 'Api').out, /--adopt Api-007/);
  assert.match(w.crew('start', '7', '--repo', 'Api', '--adopt', 'Api-007').out, /Started Api\/007/);
  assert.equal(w.next('Api/007').step, 'critique-spec');
});
