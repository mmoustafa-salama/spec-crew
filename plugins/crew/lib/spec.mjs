import fs from 'node:fs';
import path from 'node:path';
import { CrewError, git, numberOf, readJson, sha, tryGit, withLock, writeFileAtomic, writeJson } from './util.mjs';

/** The documents each human approval covers. Research is included because plans keep decisions there. */
const PLAN_FILES = ['plan.md', 'research.md', 'data-model.md', 'tasks.md'];
export const GATES = ['spec', 'plan'];

const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.name !== '.DS_Store')
    .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))
    .sort();
}

/** Ticking a task is progress, not a change of plan, so checkboxes are ignored in the hash. */
const untick = (text) => text.replace(/^(\s*[-*] \[)[xX](\])/gm, '$1 $2');
const clean = (text) => text.replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trimEnd();

export function gateFiles(dir, gate) {
  if (gate === 'spec') return [path.join(dir, 'spec.md')].filter((f) => fs.existsSync(f));
  return [...PLAN_FILES.map((f) => path.join(dir, f)).filter((f) => fs.existsSync(f)), ...walk(path.join(dir, 'contracts'))];
}

/** Hash of what a gate covers, or null when a required document is missing. */
export function gateHash(dir, gate) {
  const need = gate === 'spec' ? ['spec.md'] : ['plan.md', 'tasks.md'];
  if (need.some((f) => !fs.existsSync(path.join(dir, f)))) return null;
  // A plan answers one version of the spec, so a new spec opens the plan again.
  const basis = gate === 'plan' ? `${gateHash(dir, 'spec')}\n` : '';
  return sha(basis + gateFiles(dir, gate).map((f) => {
    const text = clean(read(f));
    return `${path.relative(dir, f)}\n${path.basename(f) === 'tasks.md' ? untick(text) : text}`;
  }).join('\n\0\n'));
}

export const stateFile = (dir) => path.join(dir, 'crew.json');
export const readState = (dir) => ({ version: 1, approvals: {}, deferred: {}, ...readJson(stateFile(dir), {}) });

/** 'missing' (documents not written), 'none' (not approved), 'stale' (changed since approval) or 'approved'. */
export function gateStatus(dir, gate) {
  const hash = gateHash(dir, gate);
  if (!hash) return 'missing';
  const a = readState(dir).approvals[gate];
  if (!a) return 'none';
  return a.hash === hash ? 'approved' : 'stale';
}

/** Placeholders of the Spec Kit template, or questions the spec still leaves open. */
export function openQuestions(dir) {
  const text = read(path.join(dir, 'spec.md'));
  return text ? [...text.matchAll(/\[NEEDS CLARIFICATION:?\s*([^\]]*)\]/g)].map((m) => m[1].trim() || 'unspecified') : [];
}

export const isTemplate = (dir, file) => /\[FEATURE NAME\]|\[###-feature-name\]|\[FEATURE\]/.test(read(path.join(dir, file)) ?? '');

/** Every checkbox is a task, so none can be overlooked. One without an ID such as T001 goes by its line, L42. */
const TASK = /^\s*[-*] \[([ xX])\]\s+(?:~~)?(?:([A-Z]{1,3}\d+[a-z]?)\b)?(?:~~)?\s*(.*)$/;
const taskId = (m, i) => m[2] ?? `L${i + 1}`;

/** Task lines with their phase. Code blocks are examples, but one that is never closed must not hide the tasks after it. */
function taskLines(text) {
  const lines = text.split('\n');
  const fences = lines.flatMap((l, i) => (/^\s*```/.test(l) ? [i] : []));
  if (fences.length % 2) fences.pop();
  const inCode = (i) => fences.filter((f) => f <= i).length % 2 === 1;
  let phase = 'Tasks';
  const out = [];
  for (const [i, line] of lines.entries()) {
    if (inCode(i)) continue;
    const h = line.match(/^##\s+(.*)$/);
    if (h) phase = h[1].trim();
    const t = line.match(TASK);
    if (t) out.push({ line: i, id: taskId(t, i), phase, title: t[3].trim(), done: t[1] !== ' ' });
  }
  return out;
}

export function parseTasks(dir) {
  const text = read(path.join(dir, 'tasks.md'));
  if (!text) return [];
  const { deferred } = readState(dir);
  // The title has to match too: after a new plan, the same number can be a different task.
  return taskLines(text).map(({ line, ...t }) => ({ ...t, deferred: deferred[t.id]?.title === t.title ? deferred[t.id].reason : null }));
}

/** The first phase that still has work, which is what one builder run takes on. */
export function openPhase(tasks) {
  const open = tasks.filter((t) => !t.done && !t.deferred);
  return open.length ? { phase: open[0].phase, tasks: open.filter((t) => t.phase === open[0].phase), left: open.length } : null;
}

export function tickTasks(dir, ids) {
  const file = path.join(dir, 'tasks.md');
  withLock(file, () => {
    const text = read(file);
    if (!text) throw new CrewError(`${file} does not exist`);
    const lines = text.split('\n');
    const tasks = taskLines(text);
    for (const id of ids) {
      const found = tasks.filter((t) => t.id === id);
      if (!found.length) throw new CrewError(`tasks.md has no ${id}`);
      if (found.length > 1) throw new CrewError(`tasks.md has ${id} ${found.length} times, so it is not clear which one is done. The architect has to renumber them.`);
      lines[found[0].line] = lines[found[0].line].replace(/\[[ xX]\]/, '[X]');
    }
    writeFileAtomic(file, lines.join('\n'));
  });
}

/** Commits crew.json alone, whatever else is staged. False when git would not take it. */
function commitState(worktree, dir, what) {
  const file = path.relative(worktree, stateFile(dir));
  git(worktree, 'add', '--', file);
  return tryGit(worktree, 'commit', '-q', '-m', `docs(${numberOf(path.basename(dir))}): ${what}`, '--only', '--', file) !== null;
}

export function deferTask(worktree, dir, id, reason) {
  if (!reason?.trim()) throw new CrewError('Give a reason: it is shown to the owner and in the pull request');
  const t = parseTasks(dir).find((x) => x.id === id);
  if (!t) throw new CrewError(`tasks.md has no ${id}`);
  if (t.done) throw new CrewError(`${id} is already done`);
  withLock(stateFile(dir), () => {
    const s = readState(dir);
    s.deferred[id] = { title: t.title, reason: reason.trim(), at: new Date().toISOString() };
    writeJson(stateFile(dir), s);
  });
  return commitState(worktree, dir, `leave ${id} for later`);
}

/**
 * Records a person's approval. Only the UserPromptExpansion hook calls this, after a person typed the
 * command; there is deliberately no CLI command for it.
 */
export function recordApproval(worktree, dir, gate) {
  if (!GATES.includes(gate)) throw new CrewError(`Approve "spec" or "plan", not "${gate}". Merges are approved in the pull request.`);
  const hash = gateHash(dir, gate);
  if (!hash) throw new CrewError(`The ${gate} is not written yet`);
  if (gate === 'spec' && openQuestions(dir).length) throw new CrewError(`The spec still has ${openQuestions(dir).length} open question(s): ${openQuestions(dir).join('; ')}`);
  if (gate === 'plan' && gateStatus(dir, 'spec') !== 'approved') throw new CrewError('Approve the spec first: the plan is built on it');
  const dirty = git(worktree, 'status', '--porcelain', '--', ...gateFiles(dir, gate));
  if (dirty) throw new CrewError(`These documents have uncommitted changes, so the approval would not say what it covers:\n${dirty}`);
  const by = tryGit(worktree, 'config', 'user.name') || 'unknown';
  withLock(stateFile(dir), () => {
    const s = readState(dir);
    s.approvals[gate] = { hash, by, at: new Date().toISOString(), commit: git(worktree, 'rev-parse', 'HEAD') };
    writeJson(stateFile(dir), s);
  });
  return { hash, by, committed: commitState(worktree, dir, `approve the ${gate}`) };
}
