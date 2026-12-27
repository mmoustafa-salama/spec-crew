import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { requireConfig } from './config.mjs';
import { updateEvidence } from './evidence.mjs';
import { CrewError, git, tryGit } from './util.mjs';
import { featureFor, listUnits, matchUnits, oneUnit, startUnit, unitAt } from './units.mjs';
import { deferTask, gateHash, gateStatus, parseTasks, tickTasks } from './spec.mjs';
import { dirtyFiles, head, nextStep, requiredReviews } from './next.mjs';
import { runChecks } from './checks.mjs';
import { ship } from './ship.mjs';

const HELP = `crew: Spec Kit features, delivered by a team of agents

  crew status [unit]                       where every unit stands and what it waits for
  crew next [unit] [--json] [--fetch]      the next step, and who takes it
  crew start <name|number> --repo <a,b>    a worktree and branch per repository
             [--from <ref>] [--adopt <worktree>] [--no-fetch]
  crew brief <unit>                        what an agent needs to know before it starts
  crew task done <unit> T001 [T002 ...]    tick tasks
  crew task defer <unit> T001 --reason ..  leave a task for later; shown in the pull request
  crew answer <unit> --reason ..           leave the work as it is and tell the reviewer why
  crew check <unit> [--stage phase|ship] [--only <name>]
  crew ship <unit> [--dry-run]             push the branch once every gate is green
  crew ui [--port 4795] [--no-open]        a page on this computer to read specs, plans and findings
  crew doctor                              check this workspace

A unit is one feature in one repository, such as Backend/063.
There is no approve command here: the owner types /crew:approve in Claude Code.`;

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: { json: { type: 'boolean' }, fetch: { type: 'boolean' }, 'no-fetch': { type: 'boolean' }, 'dry-run': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    repo: { type: 'string' }, from: { type: 'string' }, adopt: { type: 'string' }, reason: { type: 'string' }, stage: { type: 'string' }, only: { type: 'string' }, port: { type: 'string' }, 'no-open': { type: 'boolean' } },
});
const [command, ...args] = positionals;
const here = (units) => unitAt(units, process.cwd())?.key;

function steps(config, ref) {
  const units = listUnits(config);
  const chosen = matchUnits(units, ref);
  if (ref && !chosen.length) oneUnit(units, ref);
  if (opt.fetch) for (const r of new Set(chosen.map((u) => u.repo))) tryGit(config.repos[r].path, 'fetch', '-q', config.repos[r].remote);
  return chosen.map((u) => ({ unit: u, ...nextStep(config, u, units) }));
}

/** Where Spec Kit's instructions for Claude are. Newer releases install skills, older ones commands. */
function speckitFiles(...checkouts) {
  for (const d of checkouts) {
    if (fs.existsSync(path.join(d, '.claude/skills/speckit-specify'))) return { dir: path.join(d, '.claude/skills'), layout: 'a folder per skill: speckit-plan/SKILL.md' };
    if (fs.existsSync(path.join(d, '.claude/commands/speckit.specify.md'))) return { dir: path.join(d, '.claude/commands'), layout: 'a file per command: speckit-plan is speckit.plan.md' };
  }
  return null;
}

const WHO = { human: 'YOU', nobody: '-', cli: 'crew', lead: 'lead' };

const commands = {
  status() {
    const list = steps(requireConfig(), args[0]);
    if (opt.json) return console.log(JSON.stringify(list, null, 2));
    if (!list.length) return console.log('No units yet. Start one with /crew:start, or: crew start <name> --repo <repository>');
    for (const s of list) {
      const t = parseTasks(s.unit.dir);
      const mark = (g) => ({ approved: 'approved', none: 'waiting', stale: 'CHANGED', missing: '-' })[gateStatus(s.unit.dir, g)];
      const later = t.filter((x) => x.deferred && !x.done).length;
      console.log(`${s.unit.key}  ${s.unit.feature.slice(4)}\n  spec ${mark('spec')} | plan ${mark('plan')} | tasks ${t.filter((x) => x.done).length}/${t.length}${later ? ` (${later} deferred)` : ''}\n  next: [${WHO[s.who] ?? s.who}] ${s.text}${s.command ? `\n        ${s.command}` : ''}${s.url ? `\n        ${s.url}` : ''}`);
    }
  },
  next() {
    const list = steps(requireConfig(), args[0]).map(({ unit, ...s }) => ({ unit: unit.key, worktree: unit.worktree, ...s }));
    if (opt.json) return console.log(JSON.stringify(list, null, 2));
    for (const s of list) console.log(`${s.unit}: ${s.step} [${s.who}] ${s.text}`);
  },
  start() {
    const config = requireConfig();
    if (!args.length || !opt.repo) throw new CrewError('Usage: crew start <short name or number> --repo <repository,...>');
    // First, because the next free number depends on what others have pushed.
    if (!opt['no-fetch']) for (const r of Object.values(config.repos)) { console.log(`Fetching ${r.name}`); git(r.path, 'fetch', '-q', r.remote); }
    const feature = featureFor(config, args.join(' '));
    const repos = opt.repo.split(',').map((s) => s.trim()).filter(Boolean);
    if (opt.adopt && repos.length > 1) throw new CrewError('--adopt takes one repository at a time');
    for (const r of repos) {
      const u = startUnit(config, r, feature, { from: opt.from, adopt: opt.adopt, log: (m) => console.log(m) });
      console.log(`Started ${u.key} (${u.feature}) in ${u.worktree} on ${u.branch}`);
    }
  },
  brief() {
    const config = requireConfig();
    const units = listUnits(config);
    const u = oneUnit(units, args[0] ?? here(units));
    const repo = config.repos[u.repo];
    const s = nextStep(config, u, units);
    const kit = speckitFiles(u.worktree, repo.path);
    const exists = (f) => (fs.existsSync(f) ? f : null);
    console.log(JSON.stringify({
      unit: u.key, feature: u.feature, worktree: u.worktree, featureDir: u.dir, branch: u.branch, base: u.baseRef, commit: head(u),
      uncommitted: dirtyFiles(u),
      next: s,
      speckit: {
        skills: kit?.dir ?? 'not found: follow .specify/templates',
        ...(kit && { layout: kit.layout }),
        env: `SPECIFY_FEATURE=${u.feature} SPECIFY_FEATURE_DIRECTORY=specs/${u.feature} SPECIFY_FEATURE_NO_PERSIST=1`,
        scripts: 'run them with "bash", from the worktree, with the env above in front',
      },
      read: ['.specify/memory/constitution.md', 'CLAUDE.md', 'AGENTS.md'].map((f) => exists(path.join(u.worktree, f))).filter(Boolean),
      hashes: { spec: gateHash(u.dir, 'spec'), plan: gateHash(u.dir, 'plan') },
      approvals: { spec: gateStatus(u.dir, 'spec'), plan: gateStatus(u.dir, 'plan') },
      sameFeature: units.filter((x) => x.number === u.number && x.key !== u.key).map((x) => ({ unit: x.key, featureDir: x.dir, comesFirst: repo.after.includes(x.repo) })),
      checks: repo.checks, reviews: requiredReviews(u, repo), notes: repo.notes,
    }, null, 2));
  },
  task() {
    const units = listUnits(requireConfig());
    const [verb, ref, ...ids] = args;
    const u = oneUnit(units, ref);
    if (!ids.length) throw new CrewError('Name at least one task, such as T001');
    if (verb === 'done') {
      if (gateStatus(u.dir, 'spec') !== 'approved' || gateStatus(u.dir, 'plan') !== 'approved') throw new CrewError(`The spec and plan of ${u.key} are not both approved`);
      tickTasks(u.dir, ids);
    } else if (verb === 'defer') ids.forEach((id) => { if (!deferTask(u.worktree, u.dir, id, opt.reason)) console.log(`crew.json of ${u.key} could not be committed; commit it`); });
    else throw new CrewError('Use "crew task done" or "crew task defer"');
    console.log(`${u.key}: ${ids.join(', ')} ${verb === 'done' ? 'done' : 'deferred'}`);
  },
  /** For a finding the writer believes is wrong. Without this, an unchanged commit would keep its old verdict for ever. */
  answer() {
    const config = requireConfig();
    const units = listUnits(config);
    const u = oneUnit(units, args[0] ?? here(units));
    if (!opt.reason?.trim()) throw new CrewError('Give a reason: the reviewer reads it');
    const s = nextStep(config, u, units);
    const gate = { 'revise-spec': 'spec', 'revise-plan': 'plan', 'fix-review': 'code' }[s.step];
    if (!gate) throw new CrewError(`${u.key} has no open findings to answer. Next: ${s.text}`);
    const target = gate === 'code' ? head(u) : gateHash(u.dir, gate);
    updateEvidence(u, (e) => e.answers.push({ gate, target, text: opt.reason.trim(), at: new Date().toISOString() }));
    console.log(`${u.key}: answered. The ${gate === 'code' ? 'reviewer looks' : 'critic looks'} at it again.`);
  },
  async check() {
    const config = requireConfig();
    const units = listUnits(config);
    if (opt.stage && !['phase', 'ship'].includes(opt.stage)) throw new CrewError('--stage is "phase" or "ship"');
    if (!await runChecks(config, oneUnit(units, args[0] ?? here(units)), { stage: opt.stage, only: opt.only })) process.exitCode = 1;
  },
  ship() {
    const config = requireConfig();
    const units = listUnits(config);
    const target = oneUnit(units, args[0] ?? here(units));
    tryGit(target.worktree, 'fetch', '-q', config.repos[target.repo].remote);
    const r = ship(config, target, units, { dryRun: opt['dry-run'] });
    console.log(`${opt['dry-run'] ? 'Dry run, nothing pushed.' : 'Pushed.'}\n\nOpen the pull request: ${r.url ?? '(no prUrl in the config)'}\n${opt['dry-run'] ? '' : `Text saved in: ${r.file}\n`}\nTitle: ${r.title}\n\n${r.body}`);
  },
  async ui() {
    const config = requireConfig();
    const port = Number(opt.port ?? 4795);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new CrewError('--port must be a number from 1024 to 65535');
    const { startUi } = await import('./ui/server.mjs');
    await startUi({ root: config.root, port, open: !opt['no-open'] });
  },
  doctor() {
    const config = requireConfig();
    let bad = 0;
    const line = (ok, text) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FIX '} ${text}`); };
    const [maj, min] = process.versions.node.split('.').map(Number);
    line(maj > 22 || (maj === 22 && min >= 5), `Node ${process.versions.node} (needs 22.5 or later)`);
    for (const r of Object.values(config.repos)) {
      if (!tryGit(r.path, 'rev-parse', '--git-dir')) { line(false, `${r.name}: ${r.path} is not a git repository`); continue; }
      line(!!tryGit(r.path, 'rev-parse', '-q', '--verify', `${r.remote}/${r.base}`), `${r.name}: ${r.remote}/${r.base} exists`);
      line(tryGit(r.path, 'cat-file', '-e', `${r.remote}/${r.base}:.specify/memory/constitution.md`) !== null, `${r.name}: Spec Kit and a constitution are on ${r.base}`);
      line(!/\[PRINCIPLE_1_NAME\]/.test(tryGit(r.path, 'show', `${r.remote}/${r.base}:.specify/memory/constitution.md`) ?? ''), `${r.name}: the constitution is filled in, not the empty template`);
      line(!!speckitFiles(r.path), `${r.name}: Spec Kit's skills or commands for Claude are installed (.claude/skills or .claude/commands)`);
      line(!!tryGit(r.path, 'config', 'user.name'), `${r.name}: git knows your name (user.name), which approvals record`);
    }
    console.log(`${listUnits(config).length} unit(s) in progress`);
    if (bad) process.exitCode = 1;
  },
};

try {
  if (opt.help || !command) console.log(HELP);
  else if (!Object.hasOwn(commands, command)) throw new CrewError(`No command "${command}"\n\n${HELP}`);
  else await commands[command]();
} catch (e) {
  if (!(e instanceof CrewError)) throw e;
  console.error(e.message);
  process.exitCode = 1;
}
