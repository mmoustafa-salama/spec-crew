import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CrewError } from './util.mjs';
import { lastCheck, readEvidence, updateEvidence } from './evidence.mjs';
import { dirtyFiles, head } from './next.mjs';

const run = (cmd, cwd, log, env) => new Promise((done) => {
  const out = fs.openSync(log, 'w');
  const p = spawn('/bin/sh', ['-c', cmd], { cwd, env: { ...process.env, ...env }, stdio: ['ignore', out, out] });
  const end = (code) => { fs.closeSync(out); done(code); };
  p.on('error', () => end(127));
  p.on('exit', (code) => end(code ?? 1));
});

/** Runs the configured checks on a clean commit and records what really happened. */
export async function runChecks(config, unit, { stage, only, say = console.log } = {}) {
  const all = config.repos[unit.repo].checks;
  if (only && !all.some((c) => c.name === only)) throw new CrewError(`No check "${only}". Checks: ${all.map((c) => c.name).join(', ')}`);
  const list = all.filter((c) => (only ? c.name === only : !stage || c.stage === stage));
  const dirty = dirtyFiles(unit);
  if (dirty.length) throw new CrewError(`Commit first: a check only counts for a commit.\n${dirty.join('\n')}`);
  const commit = head(unit);
  let ok = true;
  for (const c of list) {
    if (!only && lastCheck(readEvidence(unit), commit, c.name)?.ok) { say(`pass  ${c.name} (already, on this commit)`); continue; }
    const log = path.join(unit.gitDir, 'crew', 'logs', `${commit.slice(0, 10)}-${c.name.replace(/\W+/g, '-')}.log`);
    fs.mkdirSync(path.dirname(log), { recursive: true });
    const from = Date.now();
    const code = await run(c.run, unit.worktree, log, { CREW_FEATURE: unit.number });
    if (head(unit) !== commit) throw new CrewError(`The branch moved while "${c.name}" ran, so its result counts for nothing. Run it again.`);
    const seconds = Math.round((Date.now() - from) / 1000);
    // What it checked is then no longer this commit.
    const changed = dirtyFiles(unit).filter((f) => !f.startsWith('??'));
    if (changed.length) fs.appendFileSync(log, `\nspec-crew: "${c.name}" changed committed files, so it does not count as passed:\n${changed.join('\n')}\n`);
    const good = code === 0 && !changed.length;
    updateEvidence(unit, (e) => e.checks.push({ name: c.name, commit, ok: good, code, seconds, log, at: new Date().toISOString() }));
    say(`${good ? 'pass ' : 'FAIL '} ${c.name} (${seconds} s)${good ? '' : `\n${fs.readFileSync(log, 'utf8').split('\n').slice(-40).join('\n')}\nFull log: ${log}`}`);
    ok &&= good;
    if (changed.length) break;
  }
  const left = dirtyFiles(unit);
  if (left.length) say(`Note: the checks left files behind; commit, ignore or remove them:\n${left.join('\n')}`);
  return ok;
}
