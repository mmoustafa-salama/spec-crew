import fs from 'node:fs';
import path from 'node:path';
import { readEvidence } from '../evidence.mjs';
import { changedFiles, head, nextStep, requiredReviews } from '../next.mjs';
import { describe } from '../ship.mjs';
import { gateFiles, gateHash, gateStatus, isTemplate, parseTasks, readState } from '../spec.mjs';
import { listUnits } from '../units.mjs';

/** What the review page shows. Everything here reads; nothing in this file writes. */
const GATES = ['spec', 'plan'];
const DOCS = ['spec.md', 'plan.md', 'research.md', 'data-model.md', 'tasks.md', 'quickstart.md'];
const MAX_TEXT = 300_000;
const attempt = (fn, fallback) => { try { return fn(); } catch { return fallback; } };
const read = (file) => attempt(() => fs.readFileSync(file, 'utf8'), null);
const short = (s) => (s ? s.slice(0, 10) : null);

function titleOf(unit) {
  const named = isTemplate(unit.dir, 'spec.md') ? null : read(path.join(unit.dir, 'spec.md'))?.match(/^#\s+(?:Feature Specification:\s*)?(.+)$/m)?.[1];
  const words = unit.feature.slice(unit.number.length + 1).replaceAll('-', ' ');
  return (named ?? words.charAt(0).toUpperCase() + words.slice(1)).trim();
}

function summary(config, unit, units) {
  const tasks = parseTasks(unit.dir);
  const s = attempt(() => nextStep(config, unit, units), null) ?? { step: 'error', who: 'nobody', text: 'The state of this unit could not be read. Run "crew status" for the reason.' };
  return {
    key: unit.key, repo: unit.repo, feature: unit.feature, number: unit.number, title: titleOf(unit), branch: unit.branch, base: unit.base,
    worktree: unit.worktree, commit: short(attempt(() => head(unit), null)),
    gates: Object.fromEntries(GATES.map((g) => [g, gateStatus(unit.dir, g)])),
    tasks: { done: tasks.filter((t) => t.done).length, total: tasks.length, deferred: tasks.filter((t) => t.deferred && !t.done).length },
    next: { step: s.step, who: s.who, text: s.text, command: s.command ?? null, url: s.url ?? null, phase: s.phase ?? null, questions: s.questions ?? null },
    // "clarify" is asked by the lead inside Claude, but it is the owner who answers.
    waits: s.who === 'human' || s.step === 'clarify',
  };
}

export function board(config) {
  const units = listUnits(config);
  return { root: config.root, repos: Object.keys(config.repos), units: units.map((u) => summary(config, u, units)) };
}

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => !e.name.startsWith('.'))
    .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])).sort();
}

/** One unit in full, or null when there is no such unit. */
export function unit(config, key) {
  const units = listUnits(config);
  const u = units.find((x) => x.key === key);
  if (!u) return null;
  const repo = config.repos[u.repo];
  const e = readEvidence(u);
  const state = readState(u.dir);
  const commit = attempt(() => head(u), null);
  const s = summary(config, u, units);
  const hashes = Object.fromEntries(GATES.map((g) => [g, gateHash(u.dir, g)]));
  const covered = Object.fromEntries(GATES.map((g) => [g, gateFiles(u.dir, g).map((f) => path.relative(u.dir, f))]));
  const files = [...DOCS.map((n) => path.join(u.dir, n)), ...walk(path.join(u.dir, 'contracts')), ...walk(path.join(u.dir, 'checklists'))]
    .filter((f) => fs.existsSync(f) && !isTemplate(u.dir, path.relative(u.dir, f)));
  const shipping = ['ship', 'merge', 'done'].includes(s.next.step);
  return {
    ...s,
    maxRounds: config.maxRounds,
    documents: files.map((f) => {
      const name = path.relative(u.dir, f);
      const text = read(f) ?? '';
      return { name, covers: GATES.find((g) => covered[g].includes(name)) ?? null, text: text.slice(0, MAX_TEXT), cut: text.length > MAX_TEXT };
    }),
    approvals: Object.fromEntries(GATES.map((g) => [g, {
      status: s.gates[g], hash: short(hashes[g]), files: covered[g],
      by: state.approvals[g]?.by ?? null, at: state.approvals[g]?.at ?? null,
    }])),
    tasks: { ...s.tasks, list: parseTasks(u.dir) },
    verdicts: e.verdicts.map((v) => ({
      role: v.role, gate: v.gate, verdict: v.verdict, summary: v.summary ?? '', findings: v.findings ?? [], at: v.at, target: short(v.target),
      current: v.target === (v.gate === 'code' ? commit : hashes[v.gate]),
    })),
    answers: e.answers.map((a) => ({ gate: a.gate, text: a.text, at: a.at, target: short(a.target) })),
    reviews: attempt(() => requiredReviews(u, repo), repo.reviews.filter((r) => !r.when).map((r) => r.role)),
    checks: repo.checks.map((c) => {
      const runs = e.checks.filter((x) => x.name === c.name && x.commit === commit);
      const last = runs.at(-1);
      return {
        name: c.name, stage: c.stage, state: last ? (last.ok ? 'passed' : 'failed') : 'none', seconds: last?.seconds ?? null, at: last?.at ?? null,
        failures: runs.filter((x) => !x.ok).length, logs: runs.map((x) => ({ name: path.basename(x.log), ok: x.ok, at: x.at })),
      };
    }),
    changedFiles: attempt(() => changedFiles(u).length, null),
    pullRequest: shipping ? attempt(() => ({ ...describe(config, u), url: e.shipped?.url ?? null, pushedAt: e.shipped?.at ?? null }), null) : null,
    sameFeature: units.filter((x) => x.number === u.number && x.key !== u.key).map((x) => summary(config, x, units)).map((x) => ({ key: x.key, text: x.next.text })),
  };
}

/** The end of one check log. The name comes from the page, so it may only be a file of this unit's log folder. */
export function log(config, key, name) {
  const u = listUnits(config).find((x) => x.key === key);
  if (!u || !/^[\w.-]+\.log$/.test(name) || name.includes('..')) return null;
  const text = read(path.join(u.gitDir, 'crew', 'logs', name));
  return text === null ? null : text.slice(-200_000);
}
