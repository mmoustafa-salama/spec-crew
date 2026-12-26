import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { SPEC, approveAll, sh, workspace, write } from './workspace.mjs';

const commitOf = (d) => sh(d.worktree, 'git rev-parse HEAD');
const build = (w, unit, d) => {
  write(path.join(d.worktree, 'src/wait.js'), 'export const wait = 1;\n');
  assert.ok(w.crew('task', 'done', unit, 'T001', 'T002', 'T003').ok);
  sh(d.worktree, 'git add -A && git commit -qm build');
};
const pass = (w, unit, d, role) => w.stop(role, { unit, gate: 'code', commit: commitOf(d), verdict: 'pass', findings: [] });

test('a new commit cancels checks and reviews', (t) => {
  const w = workspace(); t.after(w.clean);
  w.crew('start', 'wait', '--repo', 'Api');
  const d = approveAll(w, 'Api/008');
  build(w, 'Api/008', d);
  w.crew('check', 'Api/008'); pass(w, 'Api/008', d, 'reviewer'); pass(w, 'Api/008', d, 'tester');
  assert.equal(w.next('Api/008').step, 'ship');
  write(path.join(d.worktree, 'src/late.js'), '1\n');
  assert.equal(w.next('Api/008').step, 'commit');
  sh(d.worktree, 'git add -A && git commit -qm late');
  assert.equal(w.next('Api/008').step, 'check');
  assert.match(w.crew('ship', 'Api/008').out, /not ready/);
});

test('changing an approved document reopens its gate, ticking a task does not', (t) => {
  const w = workspace(); t.after(w.clean);
  w.crew('start', 'wait', '--repo', 'Api');
  const d = approveAll(w, 'Api/008');
  w.crew('task', 'done', 'Api/008', 'T001');
  assert.equal(w.next('Api/008').step, 'commit');
  fs.appendFileSync(path.join(d.featureDir, 'tasks.md'), '- [ ] T004 Something new\n');
  sh(d.worktree, 'git commit -qam more');
  assert.equal(w.next('Api/008').step, 'critique-plan');
  assert.match(w.crew('task', 'done', 'Api/008', 'T004').out, /not both approved/);
  fs.appendFileSync(path.join(d.featureDir, 'spec.md'), '- FR-009 More\n');
  sh(d.worktree, 'git commit -qam more');
  assert.equal(w.next('Api/008').step, 'critique-spec');
});

test('failing checks go to the builder, and reviews that keep failing go to the owner', (t) => {
  const w = workspace({ maxRounds: 2 }); t.after(w.clean);
  w.crew('start', 'wait', '--repo', 'Api');
  const u = 'Api/008';
  const d = approveAll(w, u);
  write(path.join(d.worktree, 'src/broken.js'), '');
  build(w, u, d);
  assert.equal(w.crew('check', u, '--stage', 'phase').ok, false);
  assert.equal(w.next(u).step, 'fix-checks');
  fs.rmSync(path.join(d.worktree, 'src/broken.js'));
  for (const round of [1, 2]) {
    write(path.join(d.worktree, 'src/fix.js'), `${round}\n`);
    sh(d.worktree, 'git add -A && git commit -qm fix');
    w.crew('check', u, '--stage', 'phase');
    // "pass" with a blocker in it counts as changes.
    w.stop('reviewer', { unit: u, gate: 'code', commit: commitOf(d), verdict: 'pass', findings: [{ severity: 'blocker', what: `bad ${round}` }] });
    pass(w, u, d, 'tester');
    assert.equal(w.next(u).step, round < 2 ? 'fix-review' : 'stuck');
  }
  assert.deepEqual([w.next(u).step, w.next(u).who, w.next(u).findings[0].what], ['stuck', 'human', 'bad 2']);
  w.type(`/crew:go ${u}`);
  assert.equal(w.next(u).step, 'fix-review');
  write(path.join(d.worktree, 'src/fix.js'), '3\n');
  sh(d.worktree, 'git add -A && git commit -qm fix');
  w.crew('check', u, '--stage', 'phase');
  assert.deepEqual([w.next(u).step, w.next(u).earlier.reviewer[0].what, w.next(u).earlier.tester], ['review', 'bad 2', undefined]);
});

test('every checkbox counts as a task, with or without a usual ID', (t) => {
  const w = workspace(); t.after(w.clean);
  w.crew('start', 'wait', '--repo', 'Api');
  approveAll(w, 'Api/008', { tasks: '# Tasks\n\n## Phase 1\n\n- [x] ~~T001~~ Dropped\n- [ ] W002 Other prefix\n* [ ] No ID at all\n\n```\n- [ ] T999 An example\n```\n' });
  assert.deepEqual(w.next('Api/008').tasks, ['W002 Other prefix', 'L7 No ID at all']);
  assert.ok(w.crew('task', 'done', 'Api/008', 'W002', 'L7').ok);
  assert.equal(w.next('Api/008').step, 'commit');
});

test('a finding the writer disputes goes back to the reviewer instead of round in circles', (t) => {
  const w = workspace(); t.after(w.clean);
  w.crew('start', 'wait', '--repo', 'Api');
  const u = 'Api/008';
  const d = JSON.parse(w.crew('brief', u).out);
  write(path.join(d.featureDir, 'spec.md'), SPEC);
  sh(d.worktree, 'git add -A && git commit -qm spec');
  const judge = (verdict) => w.stop('critic', { unit: u, gate: 'spec', hash: w.next(u).hash ?? JSON.parse(w.crew('brief', u).out).hashes.spec, verdict, findings: verdict === 'pass' ? [] : [{ severity: 'major', what: 'no limit' }] });
  assert.match(w.crew('answer', u, '--reason', 'x').out, /no open findings/);
  judge('changes');
  assert.equal(w.next(u).step, 'revise-spec');
  assert.match(w.crew('answer', u).out, /Give a reason/);
  assert.ok(w.crew('answer', u, '--reason', 'the owner wants no limit').ok);
  assert.deepEqual([w.next(u).step, w.next(u).answer, w.next(u).earlier[0].what], ['critique-spec', 'the owner wants no limit', 'no limit']);
  judge('changes');
  assert.equal(w.next(u).step, 'revise-spec');
  w.crew('answer', u, '--reason', 'still'); judge('changes');
  assert.deepEqual([w.next(u).step, w.next(u).critic, w.next(u).findings[0].what], ['approve-spec', 'still asks for changes', 'no limit']);
});

test('the same for code: the commit stays, only the reviewer who objected looks again', (t) => {
  const w = workspace(); t.after(w.clean);
  w.crew('start', 'wait', '--repo', 'Api');
  const u = 'Api/008';
  const d = approveAll(w, u);
  build(w, u, d); w.crew('check', u);
  pass(w, u, d, 'tester');
  w.stop('reviewer', { unit: u, gate: 'code', commit: commitOf(d), verdict: 'changes', findings: [{ severity: 'major', what: 'odd' }] });
  assert.equal(w.next(u).step, 'fix-review');
  w.crew('answer', u, '--reason', 'it is what the spec says');
  assert.deepEqual([w.next(u).roles, w.next(u).answers], [['reviewer'], { reviewer: 'it is what the spec says' }]);
  pass(w, u, d, 'reviewer');
  assert.equal(w.next(u).step, 'ship');
});

test('a plan with no tasks cannot pass for a finished one', (t) => {
  const w = workspace(); t.after(w.clean);
  w.crew('start', 'wait', '--repo', 'Api');
  approveAll(w, 'Api/008', { tasks: '# Tasks\n\n1. T001 Not a checkbox\n' });
  assert.deepEqual([w.next('Api/008').step, w.next('Api/008').who], ['plan', 'architect']);
});

test('a code block that is never closed hides no tasks, and a number used twice is not ticked twice', (t) => {
  const w = workspace(); t.after(w.clean);
  w.crew('start', 'wait', '--repo', 'Api');
  approveAll(w, 'Api/008', { tasks: '# Tasks\n\n```\n- [ ] T001 One\n- [ ] T002 Two\n- [ ] T002 Another two\n' });
  assert.equal(w.next('Api/008').tasks.length, 3);
  assert.match(w.crew('task', 'done', 'Api/008', 'T001', 'T002').out, /has T002 2 times/);
  assert.equal(w.next('Api/008').tasks.length, 3);
});

test('a task left for later stays so only while it is the same task', (t) => {
  const w = workspace(); t.after(w.clean);
  w.crew('start', 'wait', '--repo', 'Api');
  const d = approveAll(w, 'Api/008', { tasks: '# Tasks\n\n## Phase 1\n\n- [ ] T001 Try it live\n- [ ] T002 Code\n' });
  assert.ok(w.crew('task', 'defer', 'Api/008', 'T001', '--reason', 'needs dev').ok);
  assert.deepEqual(w.next('Api/008').tasks, ['T002 Code']);
  approveAll(w, 'Api/008', { tasks: '# Tasks\n\n## Phase 1\n\n- [ ] T001 Check permissions\n- [ ] T002 Code\n' });
  assert.deepEqual(w.next('Api/008').tasks, ['T001 Check permissions', 'T002 Code']);
  assert.equal(sh(d.worktree, 'git status --porcelain'), '');
});

test('security also reviews a file that was moved away, and one with an Arabic name', (t) => {
  const w = workspace({ repos: { Api: { reviews: [{ role: 'reviewer' }, { role: 'security', when: ['src/app.js', 'src/auth/**'] }] } } }); t.after(w.clean);
  for (const [n, change] of [['008', 'git mv src/app.js src/main.js'], ['009', 'mkdir -p src/auth && echo 1 > src/auth/دخول.js']]) {
    w.crew('start', 'wait', '--repo', 'Api');
    const d = approveAll(w, `Api/${n}`);
    sh(d.worktree, change);
    build(w, `Api/${n}`, d); w.crew('check', `Api/${n}`);
    assert.deepEqual(w.next(`Api/${n}`).roles, ['reviewer', 'security']);
  }
});

test('the pull request says when a check needed more than one try', (t) => {
  const w = workspace({ repos: { Api: { checks: [{ name: 'flaky', run: 'test -e "$(git rev-parse --git-dir)/tried" || { touch "$(git rev-parse --git-dir)/tried"; exit 1; }' }] } } }); t.after(w.clean);
  w.crew('start', 'wait', '--repo', 'Api');
  const d = approveAll(w, 'Api/008');
  build(w, 'Api/008', d);
  w.crew('check', 'Api/008'); w.crew('check', 'Api/008');
  pass(w, 'Api/008', d, 'reviewer'); pass(w, 'Api/008', d, 'tester');
  assert.match(w.crew('ship', 'Api/008', '--dry-run').out, /Check passed: flaky .*after failing 1 time/);
});

test('settings that would weaken a gate are refused', (t) => {
  const check = { name: 'unit', run: 'true' };
  for (const [repo, rest, message] of [
    [{ checks: [check, { ...check, run: 'false' }] }, {}, /two checks called "unit"/],
    [{ reviews: [{ role: 'reviewer' }, { role: 'security', when: 'src/**' }] }, {}, /must be a list/],
    [{}, { maxRounds: 0 }, /above 0/],
  ]) { const w = workspace({ repos: { Api: repo }, ...rest }); t.after(w.clean); assert.match(w.crew('status').out, message); }
});

test('a spec that is approved again opens the plan again', (t) => {
  const w = workspace(); t.after(w.clean);
  w.crew('start', 'wait', '--repo', 'Api');
  const u = 'Api/008';
  const d = approveAll(w, u);
  build(w, u, d);
  fs.appendFileSync(path.join(d.featureDir, 'spec.md'), '- FR-002 Buyers get an email.\n');
  sh(d.worktree, 'git commit -qam more');
  w.stop('critic', { unit: u, gate: 'spec', hash: w.next(u).hash, verdict: 'pass', findings: [] });
  w.type(`/crew:approve spec ${u}`);
  assert.equal(w.next(u).step, 'critique-plan');
});

test('the critic counts its rounds afresh after an approval', (t) => {
  const w = workspace({ maxRounds: 1 }); t.after(w.clean);
  w.crew('start', 'wait', '--repo', 'Api');
  const u = 'Api/008';
  const d = JSON.parse(w.crew('brief', u).out);
  write(path.join(d.featureDir, 'spec.md'), SPEC);
  sh(d.worktree, 'git add -A && git commit -qm spec');
  w.stop('critic', { unit: u, gate: 'spec', hash: w.next(u).hash, verdict: 'changes', findings: [{ severity: 'major', what: 'no limit' }] });
  assert.equal(w.next(u).step, 'approve-spec');
  w.type('/crew:go');
  w.type(`/crew:go ${u}`);
  assert.equal(w.next(u).step, 'approve-spec', 'carrying on does not take the waiting approval back');
  assert.ok(w.type(`/crew:approve spec ${u}`).hookSpecificOutput);
  fs.appendFileSync(path.join(d.featureDir, 'spec.md'), '- FR-002 More\n');
  sh(d.worktree, 'git commit -qam more');
  assert.equal(w.next(u).step, 'critique-spec');
});

test('a slow check that failed for a reason outside the code can be run again', (t) => {
  const w = workspace({ repos: { Api: { checks: [{ name: 'quick', run: 'true' }, { name: 'slow', stage: 'ship', run: 'test -e ../docker-is-up' }] } } }); t.after(w.clean);
  w.crew('start', 'wait', '--repo', 'Api');
  const u = 'Api/008';
  const d = approveAll(w, u);
  build(w, u, d); w.crew('check', u, '--stage', 'phase'); pass(w, u, d, 'reviewer'); pass(w, u, d, 'tester');
  w.crew('check', u, '--stage', 'ship');
  const s = w.next(u);
  assert.deepEqual([s.step, s.command], ['fix-checks', `crew check ${u} --stage ship`]);
  write(path.join(w.root, 'docker-is-up'), '');
  assert.ok(w.crew(...s.command.split(' ').slice(1)).ok);
  assert.equal(w.next(u).step, 'ship');
});

test('a check that changes committed files does not pass', (t) => {
  const w = workspace({ repos: { Api: { checks: [{ name: 'format', run: 'echo $CREW_FEATURE >> src/app.js; cat src/app.js; exit 0' }] } } }); t.after(w.clean);
  w.crew('start', 'wait', '--repo', 'Api');
  const d = approveAll(w, 'Api/008');
  build(w, 'Api/008', d);
  const r = w.crew('check', 'Api/008');
  assert.equal(r.ok, false);
  assert.match(r.out, /008[\s\S]*changed committed files/);
  sh(d.worktree, 'git checkout -- src/app.js');
  assert.equal(w.next('Api/008').step, 'fix-checks');
});
