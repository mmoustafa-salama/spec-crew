import fs from 'node:fs';
import path from 'node:path';
import { CrewError, mainCheckout, readJson, real } from './util.mjs';

export const CONFIG_NAME = 'crew.config.json';
export const REVIEW_ROLES = ['reviewer', 'tester', 'security'];

/**
 * Walks up from a path to the workspace that holds crew.config.json. Null when there is none.
 * The file may sit in the folder that holds the repositories, or be committed in a repository itself.
 * A worktree then carries its own copy, which a branch could change: the main checkout's is the one that counts.
 */
export function findRoot(from) {
  let dir = real(from);
  for (;;) {
    const main = mainCheckout(dir);
    const found = main ? findRoot(main) : fs.existsSync(path.join(dir, CONFIG_NAME)) ? dir : null;
    if (found) return found;
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

export function loadConfig(root) {
  const raw = readJson(path.join(root, CONFIG_NAME));
  if (!raw) throw new CrewError(`No ${CONFIG_NAME} in ${root}`);
  const bad = (m) => { throw new CrewError(`${CONFIG_NAME}: ${m}`); };
  if (!raw.repos || typeof raw.repos !== 'object' || !Object.keys(raw.repos).length) bad('"repos" must name at least one repository');
  const repos = {};
  for (const [name, r] of Object.entries(raw.repos)) {
    if (!/^[\w.-]+$/.test(name)) bad(`repository name "${name}" may use letters, digits, dot, dash and underscore only`);
    if (!r.base) bad(`repos.${name}.base (the branch pull requests go to) is missing`);
    const checks = (r.checks ?? []).map((c) => {
      if (!c.name || !c.run) bad(`every check of ${name} needs "name" and "run"`);
      const stage = c.stage ?? 'phase';
      if (!['phase', 'ship'].includes(stage)) bad(`check "${c.name}" of ${name}: stage must be "phase" or "ship"`);
      return { name: c.name, run: c.run, stage };
    });
    // Results are looked up by name, so a second check with the same name would never run.
    const twice = checks.find((c, i) => checks.findIndex((x) => x.name === c.name) !== i);
    if (twice) bad(`${name} has two checks called "${twice.name}"`);
    if (!checks.length) bad(`repos.${name}.checks is empty, so nothing would prove the code works`);
    const reviews = (r.reviews ?? [{ role: 'reviewer' }, { role: 'tester' }]).map((v) => {
      if (!REVIEW_ROLES.includes(v.role)) bad(`review role "${v.role}" of ${name} is not one of ${REVIEW_ROLES.join(', ')}`);
      if (v.when !== undefined && !(Array.isArray(v.when) && v.when.length)) bad(`"when" of ${v.role} in ${name} must be a list of file patterns`);
      return { role: v.role, when: v.when ?? null };
    });
    if (!reviews.some((v) => v.role === 'reviewer' && !v.when)) bad(`repos.${name}.reviews must include "reviewer" without a "when"`);
    repos[name] = {
      name,
      path: path.resolve(root, r.path ?? name),
      base: r.base,
      remote: r.remote ?? 'origin',
      after: r.after ?? [],
      setup: r.setup ?? [],
      planPaths: r.planPaths ?? ['docs/adr/**'],
      notes: r.notes ?? [],
      checks,
      reviews,
      prUrl: r.prUrl ?? null,
    };
  }
  for (const r of Object.values(repos)) for (const a of r.after) if (!repos[a]) bad(`repos.${r.name}.after names "${a}", which is not a repository here`);
  if (raw.maxRounds !== undefined && !(Number.isInteger(raw.maxRounds) && raw.maxRounds > 0)) bad('"maxRounds" must be a whole number above 0');
  return { root, repos, branchPrefix: raw.branchPrefix ?? 'feat/', maxRounds: raw.maxRounds ?? 3, prFooter: raw.prFooter ?? '' };
}

export function requireConfig(from = process.cwd()) {
  const root = findRoot(from);
  if (!root) throw new CrewError(`No ${CONFIG_NAME} here or in a folder above. See the spec-crew README, "Set up a workspace".`);
  return loadConfig(root);
}
