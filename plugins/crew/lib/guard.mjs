import fs from 'node:fs';
import path from 'node:path';
import { CONFIG_NAME, findRoot, loadConfig } from './config.mjs';
import { inside, matchesAny, real } from './util.mjs';
import { listUnits, unitAt } from './units.mjs';
import { gateStatus } from './spec.mjs';
import { gitCall, parseCommands, writeTargets } from './shell.mjs';
import { isCrewSession, sessionsDir } from './sessions.mjs';

const READ_ONLY = ['critic', 'reviewer', 'tester', 'security'];
const deny = (reason) => ({ deny: `spec-crew: ${reason}` });

export const roleOf = (event) => (event.agent_type?.startsWith('crew:') ? event.agent_type.slice(5) : null);

/** Files only the tool itself may write: approvals, evidence and unit markers. */
function isProtected(p, root, units) {
  return /\/specs\/[^/]+\/crew\.json$/.test(p) || /\/crew\/(unit|evidence)\.json$/.test(p)
    || inside(p, path.join(root, '.crew')) || inside(p, sessionsDir(root)) || units.some((u) => inside(p, path.join(u.gitDir, 'crew')));
}

const inShared = (config, p) => Object.values(config.repos).some((r) => inside(p, real(r.path)));

/** May this file be written now? Returns null, or { deny }. */
export function checkWrite(ctx, file) {
  const { config, units, role } = ctx;
  const p = real(file);
  if (isProtected(p, config.root, units)) return deny(`${path.basename(p)} is written by the tool only. Approvals come from the owner typing /crew:approve; evidence comes from checks and reviewers.`);
  if (ctx.crew && path.basename(p) === CONFIG_NAME && (inside(p, config.root) || units.some((u) => inside(p, u.worktree)))) return deny(`${CONFIG_NAME} sets the gates, so the crew may not change it. Tell the owner what you would change.`);
  const unit = units.find((u) => inside(p, u.worktree));

  if (!unit) {
    if (role && inside(p, config.root)) return deny(`agents write only inside a unit's worktree, and ${p} is outside. Run "crew brief <unit>" for the right folder.`);
    if (ctx.crew && inShared(config, p)) return deny(`${p} is in a shared checkout, which other sessions use. The crew works in a unit's worktree; use another session for other work.`);
    return null;
  }
  if (READ_ONLY.includes(role)) return deny(`the ${role} does not change files. Put it in your findings; the builder fixes it.`);

  const rel = path.relative(unit.worktree, p);
  const repo = config.repos[unit.repo];
  const inFeature = inside(p, unit.dir);
  const doc = inFeature ? path.relative(unit.dir, p) : null;
  const early = doc === 'spec.md' || doc?.startsWith('checklists/') || doc?.startsWith('reference/') || rel === '.specify/feature.json';
  const planning = inFeature || matchesAny(rel, repo.planPaths);

  if (role === 'analyst' && !early) return deny(`the analyst writes the spec only, not ${rel}`);
  if (role === 'architect' && !planning) return deny(`the architect writes the plan, tasks and decision records only, not ${rel}`);
  if (role === 'architect' && doc === 'spec.md') return deny('the spec belongs to the analyst. Report what is wrong with it instead.');
  if (role === 'builder' && inFeature && doc !== 'quickstart.md') return deny(`builders do not change ${rel}. Tick tasks with "crew task done <unit> T001". If the plan is wrong, stop and report it.`);
  if (early) return null;

  const spec = gateStatus(unit.dir, 'spec');
  if (spec !== 'approved') return deny(`${rel} has to wait: the spec of ${unit.key} is ${spec === 'stale' ? 'changed since it was approved' : 'not approved'}. The owner approves it with /crew:approve spec ${unit.key}.`);
  if (planning) return null;
  const plan = gateStatus(unit.dir, 'plan');
  if (plan !== 'approved') return deny(`${rel} has to wait: the plan of ${unit.key} is ${plan === 'stale' ? 'changed since it was approved' : 'not approved'}. The owner approves it with /crew:approve plan ${unit.key}.`);
  return null;
}

function checkGit(ctx, call, cwd) {
  const { sub, args } = call;
  const has = (...f) => args.some((a) => f.includes(a));
  if (sub === 'push') return deny('do not push directly. "crew ship <unit>" pushes once the checks and reviews are green.');
  if (call.noHooks || has('--no-verify') || (sub === 'commit' && args.some((a) => /^-[a-z]*n[a-z]*$/.test(a)))) return deny('commit hooks may not be skipped');
  if (sub === 'worktree' && ['add', 'remove', 'move', 'prune'].includes(args[0])) return deny('"crew start" makes worktrees, and the owner removes them');
  if (sub === 'update-ref' || (sub === 'branch' && has('-f', '-D', '-d', '-m', '-M', '--force', '--delete'))) return deny('branches of other work are not yours to move or delete');
  const names = args.filter((a) => !a.startsWith('-'));
  const restores = args.includes('--') || (names.length && !has('-b', '-B', '--orphan', '--detach') && fs.existsSync(path.resolve(cwd, names.at(-1))));
  const moves = sub === 'switch' || (sub === 'checkout' && !restores && names.length);
  if (moves) return deny('a unit stays on its own branch, and other sessions use the shared checkouts. Use "git show <ref>:<file>" to read another version.');
  if (ctx.crew && ['commit', 'merge', 'pull', 'rebase', 'reset', 'stash', 'cherry-pick', 'revert', 'am', 'apply', 'restore', 'clean', 'add', 'rm', 'mv', 'checkout'].includes(sub)) {
    if (READ_ONLY.includes(ctx.role)) return deny(`the ${ctx.role} does not change the repository`);
    if (!unitAt(ctx.units, cwd)) return deny(`run git ${sub} inside the unit's worktree, not in ${cwd}`);
  }
  return null;
}

function checkCommand(ctx, cmd, cwd) {
  const w = cmd.words;
  const name = (w[0] ?? '').split('/').pop();
  const line = w.join(' ');
  const call = gitCall(w);
  if (call) return checkGit(ctx, call, call.dir ? path.resolve(cwd, call.dir) : cwd);
  if ((name === 'az' && /\brepos (pr (create|update|set-vote|reviewer|policy)|policy|ref|import|update|delete)\b/.test(line)) || (name === 'gh' && /\bpr (create|merge|review|edit|close|ready)\b/.test(line)) || (name === 'glab' && /\bmr (create|merge|approve|update|close)\b/.test(line))
    || (['curl', 'az', 'gh', 'glab', 'http', 'wget'].includes(name) && /pullrequests?|\/pulls\/|merge_requests|\/merge\b/i.test(line) && /(-X|--method|--http-method|-d|--data|--body|--in-file)\b/.test(line))) {
    return deny('pull requests are opened, approved and merged by the owner');
  }
  if (name === 'crew' && ctx.role) {
    if (['ship', 'start', 'ui'].includes(w[1])) return deny(`"crew ${w[1]}" is for the session that leads the crew`);
    if (w[1] === 'task' && w[2] === 'defer') return deny('the owner decides which tasks wait. Report the task and the reason; the lead asks.');
    if (w[1] === 'task' && ctx.role !== 'builder') return deny('only the builder ticks tasks');
    if (w[1] === 'answer' && READ_ONLY.includes(ctx.role)) return deny('findings are answered by the agent that wrote the work');
  }
  return null;
}

/** Decides one PreToolUse event. Null means spec-crew has nothing to say about it. */
export function decide(event) {
  const cwd = event.cwd ?? process.cwd();
  const input = event.tool_input ?? {};
  const file = input.file_path ?? input.notebook_path;
  // Bash, and Monitor, which runs a shell command as well.
  const command = typeof input.command === 'string' ? input.command : null;
  const starts = [file && path.resolve(cwd, file), cwd, ...(command?.match(/\/[^\s'"`;|&()<>]+/g) ?? []).slice(0, 20)].filter(Boolean);
  let root = null;
  for (const s of starts) if ((root = findRoot(s))) break;
  if (!root) return null;

  const config = loadConfig(root);
  const units = listUnits(config);
  const role = roleOf(event);
  const crew = !!role || isCrewSession(root, event.session_id);
  const ctx = { config, units, role, crew };
  if (file) return checkWrite(ctx, path.resolve(cwd, file));
  if (command === null) return null;

  let here = cwd;
  for (const cmd of parseCommands(command)) {
    const program = (cmd.words[0] ?? '').split('/').pop();
    const line = cmd.words.join(' ');
    if (program === 'claude' && /crew:approve/.test(command)) return deny('only the owner approves, by typing /crew:approve in their own session');
    if (program === 'hook.mjs' || (/^(node|deno|bun)$/.test(program) && /\bcrew\/hooks\/hook\.mjs\b/.test(line))) return deny('only Claude Code itself sends events to the hooks');
    if (/^(node|python[\d.]*|perl|ruby|deno|bun)$/.test(program) && /\bcrew\.json|crew\/(evidence|unit|sessions)\b|\.crew\/|recordApproval|updateEvidence/.test(line)) return deny('approvals and evidence are written by the tool only');
    if (cmd.words[0] === 'cd' && cmd.words[1]) { here = path.resolve(here, cmd.words[1].replace(/^~(?=\/|$)/, process.env.HOME ?? '~')); continue; }
    const call = gitCall(cmd.words);
    const at = call?.dir ? path.resolve(here, call.dir) : here;
    // The leading session is an ordinary session too: its git work in repositories the crew does not run is its own.
    if (role || unitAt(units, at) || (crew && (!call || inShared(config, real(at))))) {
      const d = checkCommand(ctx, cmd, here);
      if (d) return d;
    }
    for (const t of writeTargets(cmd)) {
      if (/[$*?]/.test(t)) continue;
      const d = checkWrite(ctx, path.resolve(here, t));
      if (d) return d;
    }
  }
  return null;
}
