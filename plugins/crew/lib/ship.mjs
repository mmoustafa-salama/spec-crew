import fs from 'node:fs';
import path from 'node:path';
import { CrewError, git, writeFileAtomic } from './util.mjs';
import { lastCheck, lastVerdict, readEvidence, updateEvidence } from './evidence.mjs';
import { head, nextStep, requiredReviews } from './next.mjs';
import { parseTasks, readState } from './spec.mjs';

const titleOf = (unit) => (fs.readFileSync(path.join(unit.dir, 'spec.md'), 'utf8').match(/^#\s+(?:Feature Specification:\s*)?(.+)$/m)?.[1] ?? unit.feature).trim();

export function describe(config, unit) {
  const repo = config.repos[unit.repo];
  const e = readEvidence(unit);
  const commit = head(unit);
  const tasks = parseTasks(unit.dir);
  const later = tasks.filter((t) => t.deferred);
  const a = readState(unit.dir).approvals;
  const minor = requiredReviews(unit, repo).flatMap((r) => (lastVerdict(e, 'code', r, commit)?.findings ?? []).map((f) => `- ${r}: ${f.where ? `${f.where}: ` : ''}${f.what}`));
  const title = `feat(${unit.number}): ${titleOf(unit)}`;
  const body = [
    `Spec: \`specs/${unit.feature}/spec.md\``, '',
    '## Evidence', '',
    `For commit \`${commit.slice(0, 10)}\`:`, '',
    `- Spec approved by ${a.spec.by} on ${a.spec.at.slice(0, 10)}; plan approved by ${a.plan.by} on ${a.plan.at.slice(0, 10)}`,
    `- Tasks: ${tasks.filter((t) => t.done).length} of ${tasks.length} done`,
    ...repo.checks.map((c) => {
      const failed = e.checks.filter((x) => x.commit === commit && x.name === c.name && !x.ok).length;
      return `- Check passed: ${c.name} (${lastCheck(e, commit, c.name).seconds} s)${failed ? `, after failing ${failed} time(s) on this same commit` : ''}`;
    }),
    ...requiredReviews(unit, repo).map((r) => `- Agent review passed: ${r}`),
    ...(later.length ? ['', '## Left for later', '', ...later.map((t) => `- ${t.id} ${t.title.slice(0, 160)}: ${t.deferred}`)] : []),
    ...(minor.length ? ['', '## Small findings not fixed', '', ...minor] : []),
    ...(config.prFooter ? ['', config.prFooter] : []), '',
  ].join('\n');
  return { title, body };
}

/** The last gate. It works everything out again from the evidence, however the code got here. */
export function ship(config, unit, units, { dryRun = false } = {}) {
  const s = nextStep(config, unit, units);
  if (s.step !== 'ship') throw new CrewError(`${unit.key} is not ready to ship. Next: ${s.text}`);
  if (!unit.branch || unit.branch === unit.base) throw new CrewError(`${unit.worktree} is not on a feature branch`);
  const repo = config.repos[unit.repo];
  const { title, body } = describe(config, unit);
  const file = path.join(unit.gitDir, 'crew', 'pull-request.md');
  // In the path of a link a slash stays as it is, which GitHub needs; after the "?" it is encoded, which Azure DevOps expects.
  const fill = (part, enc) => part.replaceAll('{branch}', enc(unit.branch)).replaceAll('{base}', enc(unit.base));
  const [before, ...after] = (repo.prUrl ?? '').split('?');
  const url = repo.prUrl ? [fill(before, (s) => encodeURIComponent(s).replaceAll('%2F', '/')), ...after.map((p) => fill(p, encodeURIComponent))].join('?') : null;
  if (!dryRun) {
    writeFileAtomic(file, `${title}\n\n${body}`);
    git(unit.worktree, 'push', '-q', repo.remote, `${s.commit}:refs/heads/${unit.branch}`);
    updateEvidence(unit, (e) => { e.shipped = { commit: s.commit, at: new Date().toISOString(), url }; });
  }
  return { title, body, url, file };
}
