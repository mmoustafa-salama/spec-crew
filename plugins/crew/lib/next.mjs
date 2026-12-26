import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { git, matchesAny, tryGit } from './util.mjs';
import { gateFiles, gateHash, gateStatus, isTemplate, openPhase, openQuestions, parseTasks } from './spec.mjs';
import { answerTo, lastCheck, lastFindings, lastVerdict, readEvidence, rounds } from './evidence.mjs';

export const head = (unit) => git(unit.worktree, 'rev-parse', 'HEAD');
export const dirtyFiles = (unit) => git(unit.worktree, 'status', '--porcelain').split('\n').filter(Boolean);
/** Fails loudly: an empty answer would drop the reviews that depend on it. A moved file counts under both names. */
export const changedFiles = (unit) => git(unit.worktree, 'diff', '--name-only', '--no-renames', '-z', `${unit.baseRef}...HEAD`).split('\0').filter(Boolean);

/** What merging this commit into the base would give: { tree, conflicts }. Null when git cannot tell. */
function mergeResult(unit, commit) {
  const r = spawnSync('git', ['-C', unit.worktree, 'merge-tree', '--write-tree', '--name-only', '--no-messages', unit.baseRef, commit], { encoding: 'utf8' });
  if (r.status !== 0 && r.status !== 1) return null;
  const [tree, ...files] = r.stdout.split('\n').filter(Boolean);
  return { tree, conflicts: r.status === 1 ? files : [] };
}

export function isMerged(unit, evidence = readEvidence(unit)) {
  const c = evidence.shipped?.commit;
  if (!c || c !== head(unit)) return false;
  if (tryGit(unit.worktree, 'merge-base', '--is-ancestor', c, unit.baseRef) !== null) return true;
  // A squash or rebase merge makes new commits. Then the base has it all when merging would add nothing.
  const m = mergeResult(unit, c);
  return !!m && !m.conflicts.length && m.tree === tryGit(unit.worktree, 'rev-parse', `${unit.baseRef}^{tree}`);
}

/** Reviews this change needs: some only apply when matching files changed. */
export function requiredReviews(unit, repo) {
  const files = changedFiles(unit);
  return repo.reviews.filter((r) => !r.when || files.some((f) => matchesAny(f, r.when))).map((r) => r.role);
}

const step = (name, who, text, extra = {}) => ({ step: name, who, text, ...extra });
const short = (s) => s.slice(0, 10);

/** Critics look at a document before the person does; after maxRounds the person decides with the findings open. */
function critique(unit, e, gate, max, fixer) {
  const hash = gateHash(unit.dir, gate);
  const v = lastVerdict(e, gate, 'critic', hash);
  if (v?.verdict === 'pass') return null;
  const n = rounds(e, gate, 'critic');
  if (n >= max) return null;
  const answer = answerTo(e, v);
  if (!v || answer) return step(`critique-${gate}`, 'critic', `Challenge the ${gate} before the owner reads it`, { hash, earlier: lastFindings(e, gate, 'critic'), answer });
  return step(`revise-${gate}`, fixer, `Answer the critic's findings on the ${gate} (round ${n} of ${max})`, { findings: v.findings });
}

/** What the owner should know about the critic's view of the version in front of them. */
function forOwner(unit, e, gate) {
  const v = lastVerdict(e, gate, 'critic', gateHash(unit.dir, gate));
  const findings = v?.findings ?? lastFindings(e, gate, 'critic');
  const critic = v?.verdict === 'pass' ? 'passed' : v ? 'still asks for changes' : 'has not seen this version; the findings are about an earlier one';
  return { critic, findings };
}

const uncommitted = (unit, gate) => git(unit.worktree, 'status', '--porcelain', '--', ...gateFiles(unit.dir, gate)).split('\n').filter(Boolean);

/** The one thing that happens next for a unit. Everything else in the tool follows from this. */
export function nextStep(config, unit, units) {
  const repo = config.repos[unit.repo];
  const e = readEvidence(unit);
  const max = config.maxRounds;
  const upstream = units.filter((u) => u.number === unit.number && repo.after.includes(u.repo));
  const has = (f) => fs.existsSync(path.join(unit.dir, f)) && !isTemplate(unit.dir, f);

  if (isMerged(unit, e)) return step('done', 'nobody', `Merged into ${unit.base}. Remove the worktree when you no longer need it.`);

  if (!has('spec.md')) {
    const wait = upstream.find((u) => gateStatus(u.dir, 'plan') !== 'approved');
    if (wait) return step('wait', 'nobody', `Waits for the approved plan of ${wait.key}, which fixes the API this one uses`);
    return step('specify', 'analyst', 'Write the spec');
  }
  const spec = gateStatus(unit.dir, 'spec');
  if (spec !== 'approved') {
    const q = openQuestions(unit.dir);
    if (q.length) return step('clarify', 'lead', `Ask the owner ${q.length} open question(s), then have the analyst write the answers in`, { questions: q });
    const files = uncommitted(unit, 'spec');
    if (files.length) return step('commit', 'analyst', 'Commit the spec, so that an approval says what it covers', { files });
    const c = critique(unit, e, 'spec', max, 'analyst');
    if (c) return c;
    return step('approve-spec', 'human', spec === 'stale' ? 'The spec changed after it was approved: read it again and approve' : 'Read the spec and approve it', { command: `/crew:approve spec ${unit.key}`, hash: short(gateHash(unit.dir, 'spec')), ...forOwner(unit, e, 'spec') });
  }

  if (!has('plan.md') || !has('tasks.md')) return step('plan', 'architect', 'Write the plan and the task list');
  const tasks = parseTasks(unit.dir);
  if (!tasks.length) return step('plan', 'architect', 'tasks.md has no tasks, so nothing would be built: write them as "- [ ] T001 ..."');
  const plan = gateStatus(unit.dir, 'plan');
  if (plan !== 'approved') {
    const files = uncommitted(unit, 'plan');
    if (files.length) return step('commit', 'architect', 'Commit the plan, so that an approval says what it covers', { files });
    const c = critique(unit, e, 'plan', max, 'architect');
    if (c) return c;
    return step('approve-plan', 'human', plan === 'stale' ? 'The plan or tasks changed after approval: read them again and approve' : 'Read the plan and tasks and approve them', { command: `/crew:approve plan ${unit.key}`, hash: short(gateHash(unit.dir, 'plan')), ...forOwner(unit, e, 'plan') });
  }

  const dirty = dirtyFiles(unit);
  const leftovers = () => step('commit', 'builder', `Commit or remove ${dirty.length} leftover file(s)`, { files: dirty });
  const commit = head(unit);
  const checks = (stage) => repo.checks.filter((c) => c.stage === stage && !lastCheck(e, commit, c.name)?.ok);
  const checkStep = (list, stage) => {
    const failed = list.filter((c) => lastCheck(e, commit, c.name)?.ok === false);
    if (failed.length) return step('fix-checks', 'builder', `Fix the failing check(s): ${failed.map((c) => c.name).join(', ')}`, { logs: failed.map((c) => lastCheck(e, commit, c.name).log), command: `crew check ${unit.key} --stage ${stage}` });
    return step('check', 'cli', `Run the ${stage} checks: ${list.map((c) => c.name).join(', ')}`, { command: `crew check ${unit.key} --stage ${stage}` });
  };

  const open = openPhase(tasks);
  if (open) {
    const wait = upstream.find((u) => !isMerged(u));
    if (wait) return step('wait', 'nobody', `Waits for ${wait.key} to merge, so it is built against an API that exists`);
    // Between two phases, the finished one has to be committed and green before the next one starts.
    if (tasks.some((t) => t.done) && !tasks.some((t) => t.done && t.phase === open.phase)) {
      if (dirty.length) return leftovers();
      if (checks('phase').length) return checkStep(checks('phase'), 'phase');
    }
    return step('build', 'builder', `Build "${open.phase}" (${open.tasks.length} task(s), ${open.left} left in all)`, { phase: open.phase, tasks: open.tasks.map((t) => `${t.id} ${t.title}`) });
  }
  if (dirty.length) return leftovers();

  const conflicts = mergeResult(unit, commit)?.conflicts ?? [];
  if (conflicts.length) return step('sync', 'builder', `Merge ${unit.baseRef} into the branch and settle ${conflicts.length} conflict(s)`, { files: conflicts });
  if (e.shipped?.commit === commit) return step('merge', 'human', `Pushed. Open or review the pull request into ${unit.base} and merge it there`, { url: e.shipped.url });

  if (checks('phase').length) return checkStep(checks('phase'), 'phase');

  const roles = requiredReviews(unit, repo);
  const verdicts = roles.map((role) => ({ role, v: lastVerdict(e, 'code', role, commit) }));
  const stuck = verdicts.find((x) => x.v?.verdict !== 'pass' && rounds(e, 'code', x.role) >= max)?.role;
  if (stuck) return step('stuck', 'human', `The ${stuck} asked for changes ${max} times. Read the findings and decide; running /crew:go again gives it ${max} more rounds.`, { command: `/crew:go ${unit.key}`, findings: lastFindings(e, 'code', stuck) });
  const missing = verdicts.filter((x) => !x.v || answerTo(e, x.v)).map((x) => x.role);
  if (missing.length) {
    const about = (pick) => Object.fromEntries(missing.map((r) => [r, pick(r)]).filter(([, x]) => x?.length));
    return step('review', missing.join(' + '), `Review commit ${short(commit)}`, {
      roles: missing, commit, earlier: about((r) => lastFindings(e, 'code', r)), answers: about((r) => answerTo(e, lastVerdict(e, 'code', r, commit))),
    });
  }
  const changes = verdicts.filter((x) => x.v.verdict === 'changes');
  if (changes.length) return step('fix-review', 'builder', `Fix what ${changes.map((x) => x.role).join(' and ')} found`, { findings: changes.flatMap((x) => x.v.findings.map((f) => ({ from: x.role, ...f }))) });

  if (checks('ship').length) return checkStep(checks('ship'), 'ship');
  return step('ship', 'cli', 'Every gate is green: push the branch and prepare the pull request', { command: `crew ship ${unit.key}`, commit });
}
