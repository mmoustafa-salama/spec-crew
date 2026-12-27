import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CrewError, git, inside, numberOf, readJson, real, tryGit, writeJson } from './util.mjs';

/** A unit is one feature in one repository, worked on in its own git worktree. */
const marker = (gitDir) => path.join(gitDir, 'crew', 'unit.json');

function toUnit(repo, gitDir) {
  const m = readJson(marker(gitDir), null);
  const link = m && fs.readFileSync(path.join(gitDir, 'gitdir'), 'utf8').trim();
  if (!link || !fs.existsSync(link)) return null;
  const worktree = real(path.dirname(link));
  return {
    key: `${repo.name}/${numberOf(m.feature)}`,
    repo: repo.name,
    feature: m.feature,
    number: numberOf(m.feature),
    worktree,
    gitDir,
    dir: path.join(worktree, 'specs', m.feature),
    base: repo.base,
    baseRef: `${repo.remote}/${repo.base}`,
    branch: fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').match(/^ref: refs\/heads\/(.+)$/m)?.[1] ?? null,
  };
}

/** Reads git's own worktree folders without starting git: the guard does this before every tool call. */
function markedGitDirs(repo) {
  const dir = path.join(repo.path, '.git', 'worktrees');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).map((n) => real(path.join(dir, n))).filter((d) => fs.existsSync(marker(d)));
}

const worktreesOf = (repo) => (fs.existsSync(repo.path) ? (tryGit(repo.path, 'worktree', 'list', '--porcelain') ?? '') : '')
  .split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9)).filter((w) => fs.existsSync(w));

export const listUnits = (config) => Object.values(config.repos)
  .flatMap((r) => markedGitDirs(r).map((d) => toUnit(r, d)).filter(Boolean))
  .sort((a, b) => a.number.localeCompare(b.number) || a.key.localeCompare(b.key));

/** Accepts "Backend/063", "063", "63" or a feature folder name. */
export function matchUnits(units, ref) {
  if (!ref) return units;
  const slash = ref.lastIndexOf('/');
  const repo = slash > 0 ? ref.slice(0, slash).toLowerCase() : null;
  const f = ref.slice(slash + 1);
  const num = /^\d+(-\d{6})?$/.test(f) ? f.padStart(3, '0') : null;
  return units.filter((u) => (!repo || u.repo.toLowerCase() === repo) && (num ? u.number === num : u.feature === f || u.repo.toLowerCase() === f.toLowerCase()));
}

export function oneUnit(units, ref) {
  const found = matchUnits(units, ref);
  if (found.length === 1) return found[0];
  const names = (found.length ? found : units).map((u) => u.key).join(', ') || 'none yet; start one with "crew start"';
  throw new CrewError(found.length ? `"${ref ?? ''}" matches several units, name one: ${names}` : `No unit "${ref ?? ''}". Units: ${names}`);
}

export const unitAt = (units, p) => units.find((u) => inside(real(p), u.worktree)) ?? null;

/** Feature numbers are shared by all repositories, so the next one looks at every branch and folder. */
export function nextNumber(config) {
  let max = 0;
  const see = (s) => { const m = s.match(/(?:^|\/)(\d{3})-/); if (m) max = Math.max(max, Number(m[1])); };
  // Spec Kit can number features by time instead. One repository that does so decides for the feature.
  if (Object.values(config.repos).some((r) => readJson(path.join(r.path, '.specify', 'init-options.json'), {}).feature_numbering === 'timestamp')) {
    const d = new Date();
    const two = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
  }
  for (const r of Object.values(config.repos)) {
    if (!fs.existsSync(r.path)) continue;
    (tryGit(r.path, 'ls-tree', '--name-only', `${r.remote}/${r.base}`, 'specs/') ?? '').split('\n').forEach(see);
    (tryGit(r.path, 'for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/remotes') ?? '').split('\n').forEach(see);
    for (const w of worktreesOf(r)) if (fs.existsSync(path.join(w, 'specs'))) fs.readdirSync(path.join(w, 'specs')).forEach(see);
  }
  return String(max + 1).padStart(3, '0');
}

export function featureNames(config, number) {
  const names = new Set();
  for (const r of Object.values(config.repos)) {
    const onBase = tryGit(r.path, 'ls-tree', '--name-only', `${r.remote}/${r.base}`, 'specs/') ?? '';
    const dirs = [...onBase.split('\n').map((s) => path.basename(s)), ...worktreesOf(r).flatMap((w) => (fs.existsSync(path.join(w, 'specs')) ? fs.readdirSync(path.join(w, 'specs')) : []))];
    dirs.filter((d) => d.startsWith(`${number}-`)).forEach((d) => names.add(d));
  }
  return [...names];
}

const mark = (worktree, feature) => {
  const gitDir = git(worktree, 'rev-parse', '--absolute-git-dir');
  if (fs.existsSync(marker(gitDir))) throw new CrewError(`${worktree} already belongs to ${readJson(marker(gitDir)).feature}`);
  writeJson(marker(gitDir), { feature, startedAt: new Date().toISOString() });
};

const slugOf = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').split('-').slice(0, 5).join('-');

/** Resolves "063", "063-name" or a new short name to a feature folder name. */
export function featureFor(config, name) {
  if (/^\d+(-\d{6})?$/.test(name)) {
    const n = name.padStart(3, '0');
    const found = featureNames(config, n);
    if (found.length !== 1) throw new CrewError(found.length ? `Feature ${n} has several names: ${found.join(', ')}. Give the full one.` : `No repository has a feature ${n}`);
    return found[0];
  }
  if (/^(\d{8}-\d{6}|\d{3,})-[a-z0-9-]+$/.test(name)) return name;
  const slug = slugOf(name);
  if (!slug) throw new CrewError('Give the feature a short English name, for example "unit waiting list"');
  return `${nextNumber(config)}-${slug}`;
}

export function startUnit(config, repoName, feature, { from, adopt, log = () => {} } = {}) {
  const repo = config.repos[repoName];
  if (!repo) throw new CrewError(`No repository "${repoName}". Repositories: ${Object.keys(config.repos).join(', ')}`);
  if (matchUnits(listUnits(config), `${repoName}/${numberOf(feature)}`).length) throw new CrewError(`${repoName}/${numberOf(feature)} is already started`);

  if (adopt) {
    const w = real(path.resolve(config.root, adopt));
    if (!worktreesOf(repo).map(real).includes(w)) throw new CrewError(`${w} is not a worktree of ${repoName}`);
    if (w === real(repo.path)) throw new CrewError(`${w} is the shared checkout, which other sessions use. Adopt a worktree, or leave out --adopt.`);
    if (!git(w, 'branch', '--show-current')) throw new CrewError(`${w} is not on a branch`);
    if (git(w, 'branch', '--show-current') === repo.base) throw new CrewError(`${w} is on ${repo.base}; adopt a feature branch`);
    mark(w, feature);
    return matchUnits(listUnits(config), `${repoName}/${numberOf(feature)}`)[0];
  }

  // Next to the repository, also when the config is committed inside it: a worktree is never inside its own checkout.
  const worktree = path.join(path.dirname(real(repo.path)), `${path.basename(real(repo.path))}-${numberOf(feature)}`);
  if (fs.existsSync(worktree)) throw new CrewError(`${worktree} exists. To use it: crew start ${numberOf(feature)} --repo ${repoName} --adopt ${path.relative(config.root, worktree)}`);
  const branch = `${config.branchPrefix}${feature}`;
  if (tryGit(repo.path, 'rev-parse', '-q', '--verify', `refs/heads/${branch}`)) throw new CrewError(`Branch ${branch} already exists in ${repoName}. Put it in a worktree and use --adopt.`);
  git(repo.path, 'worktree', 'add', '-q', '--no-track', '-b', branch, worktree, from ?? `${repo.remote}/${repo.base}`);
  mark(worktree, feature);
  fs.mkdirSync(path.join(worktree, 'specs', feature), { recursive: true });
  for (const cmd of repo.setup) {
    log(`Setup: ${cmd}`);
    try {
      execFileSync('/bin/sh', ['-c', cmd], { cwd: worktree, env: { ...process.env, CREW_MAIN: repo.path }, stdio: ['ignore', 'ignore', 'inherit'] });
    } catch { throw new CrewError(`The unit is started in ${worktree}, but its setup failed at: ${cmd}\nFix the cause and run that command there.`); }
  }
  return matchUnits(listUnits(config), `${repoName}/${numberOf(feature)}`)[0];
}
