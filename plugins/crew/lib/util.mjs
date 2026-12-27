import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** An error whose message is meant for the person or agent running the command. */
export class CrewError extends Error {}

export function git(cwd, ...args) {
  try {
    return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).trimEnd();
  } catch (e) {
    const err = new CrewError(`git ${args.join(' ')} failed in ${cwd}: ${(e.stderr || e.message || '').toString().trim()}`);
    err.status = e.status;
    throw err;
  }
}

export function tryGit(cwd, ...args) {
  try { return git(cwd, ...args); } catch { return null; }
}

export const sha = (text) => createHash('sha256').update(text).digest('hex');

export function readJson(file, fallback) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
  try { return JSON.parse(text); } catch (e) { throw new CrewError(`${file} is not valid JSON: ${e.message}`); }
}

export function writeFileAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

export const writeJson = (file, value) => writeFileAtomic(file, JSON.stringify(value, null, 2) + '\n');

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Runs fn while holding a lock directory; agents work in parallel and share these files. */
export function withLock(target, fn) {
  const lock = `${target}.lock`;
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  for (let i = 0; ; i++) {
    try { fs.mkdirSync(lock); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let age = 0;
      try { age = Date.now() - fs.statSync(lock).mtimeMs; } catch { continue; }
      if (age > 30_000) { fs.rmSync(lock, { recursive: true, force: true }); continue; }
      if (i > 200) throw new CrewError(`${lock} is held by another process`);
      sleep(50);
    }
  }
  try { return fn(); } finally { fs.rmSync(lock, { recursive: true, force: true }); }
}

/** Resolves symlinks for the part of the path that exists, so /tmp and /private/tmp compare equal. */
export function real(p) {
  let head = path.resolve(p);
  const tail = [];
  while (!fs.existsSync(head)) {
    const up = path.dirname(head);
    if (up === head) break;
    tail.unshift(path.basename(head));
    head = up;
  }
  try { head = fs.realpathSync(head); } catch { /* keep as is */ }
  return path.join(head, ...tail);
}

export function inside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}

/** "063" of 063-name, or "20261227-101500" in a repository that numbers its features by time. */
export const numberOf = (feature) => feature.match(/^(\d{8}-\d{6}|\d{3,})-/)?.[1] ?? feature.slice(0, 3);

/** The main checkout that a linked worktree belongs to, read from git's own files. Null for anything else. */
export function mainCheckout(dir) {
  let text;
  try { text = fs.readFileSync(path.join(dir, '.git'), 'utf8'); } catch { return null; }
  const gitDir = text.match(/^gitdir: (.+)$/m)?.[1];
  if (!gitDir || !/[\\/]worktrees[\\/][^\\/]+$/.test(gitDir)) return null;
  const common = path.resolve(dir, gitDir, '..', '..');
  return path.basename(common) === '.git' ? real(path.dirname(common)) : null;
}

export const matchesAny = (file, globs) => globs.some((g) => path.matchesGlob(file, g));
