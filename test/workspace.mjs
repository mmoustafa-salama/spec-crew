import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const plugin = path.resolve(import.meta.dirname, '../plugins/crew');
const env = { ...process.env, GIT_AUTHOR_NAME: 'Owner', GIT_AUTHOR_EMAIL: 'o@example.test', GIT_COMMITTER_NAME: 'Owner', GIT_COMMITTER_EMAIL: 'o@example.test' };

export const sh = (cwd, cmd) => execFileSync('/bin/sh', ['-c', cmd], { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
export const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

/** Two repositories with bare origins: Api, and Web which comes after it. */
export function workspace({ repos = {}, ...rest } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'crew-')));
  for (const name of ['Api', 'Web']) {
    sh(root, `git init -q --bare origins/${name}.git -b dev && git clone -q origins/${name}.git ${name} 2>/dev/null`);
    const r = path.join(root, name);
    sh(r, 'git config user.name Owner && git config user.email o@example.test && git checkout -q -B dev');
    write(path.join(r, '.specify/memory/constitution.md'), '# Constitution\n');
    write(path.join(r, 'specs/007-old/spec.md'), '# Old\n');
    write(path.join(r, 'src/app.js'), 'export const x = 1;\n');
    sh(r, 'git add -A && git commit -qm init && git push -q origin dev');
  }
  const base = { base: 'dev', checks: [{ name: 'unit', run: 'test ! -e src/broken.js' }, { name: 'slow', run: 'true', stage: 'ship' }], prUrl: 'https://host/pr?s={branch}&t={base}' };
  write(path.join(root, 'crew.config.json'), JSON.stringify({ repos: { Api: { ...base, ...repos.Api }, Web: { ...base, after: ['Api'], ...repos.Web } }, ...rest }));

  return tools(root);
}

/** The crew's commands and hook events, run in `root`. `top` is the temporary folder to remove afterwards. */
export function tools(root, top = root) {
  const w = {
    root,
    crew: (...args) => { const r = spawnSync(path.join(plugin, 'bin/crew'), args, { cwd: root, env, encoding: 'utf8' }); return { ok: r.status === 0, out: r.stdout + r.stderr }; },
    next: (unit) => JSON.parse(w.crew('next', unit, '--json', '--fetch').out)[0],
    hook(event) {
      const r = spawnSync('node', [path.join(plugin, 'hooks/hook.mjs')], { cwd: root, env, encoding: 'utf8', input: JSON.stringify({ cwd: root, session_id: 's1', ...event }) });
      if (r.status !== 0) throw new Error(r.stderr);
      return r.stdout ? JSON.parse(r.stdout) : null;
    },
    /** Reason for refusal, or null when allowed. */
    tool: (tool_name, tool_input, extra = {}) => w.hook({ hook_event_name: 'PreToolUse', tool_name, tool_input, ...extra })?.hookSpecificOutput.permissionDecisionReason ?? null,
    edit: (file, role, extra) => w.tool('Write', { file_path: path.resolve(root, file) }, { ...(role && { agent_type: `crew:${role}`, agent_id: 'a1' }), ...extra }),
    bash: (command, role, extra) => w.tool('Bash', { command }, { ...(role && { agent_type: `crew:${role}`, agent_id: 'a1' }), ...extra }),
    type: (line) => { const [, name, args] = line.match(/^\/(\S+)\s*(.*)$/); return w.hook({ hook_event_name: 'UserPromptExpansion', expansion_type: 'slash_command', command_name: name, command_args: args, command_source: 'plugin', prompt: line }); },
    stop: (role, v, extra) => w.hook({ hook_event_name: 'SubagentStop', agent_type: `crew:${role}`, stop_hook_active: false, last_assistant_message: v && `Report.\n\n\`\`\`crew-verdict\n${JSON.stringify(v)}\n\`\`\``, ...extra }),
    clean: () => fs.rmSync(top, { recursive: true, force: true }),
  };
  return w;
}

export const SPEC = '# Feature Specification: Unit waiting list\n\n- FR-001 A buyer can wait for a unit.\n';
export const TASKS = '# Tasks\n\n## Phase 1: Setup\n\n- [ ] T001 Make the folder src/wait\n\n## Phase 2: Waiting list\n\n- [ ] T002 [P] Test in src/wait.test.js\n- [ ] T003 Code in src/wait.js\n';

/** Writes, criticises and approves the documents of a unit, as the crew and the owner would. */
export function approveAll(w, unit, { spec = SPEC, tasks = TASKS } = {}) {
  const dir = JSON.parse(w.crew('brief', unit).out);
  write(path.join(dir.featureDir, 'spec.md'), spec);
  sh(dir.worktree, 'git add -A && git commit -q --allow-empty -m spec');
  w.stop('critic', { unit, gate: 'spec', hash: JSON.parse(w.crew('brief', unit).out).hashes.spec, verdict: 'pass', findings: [] });
  w.type(`/crew:approve spec ${unit}`);
  write(path.join(dir.featureDir, 'plan.md'), '# Plan\n');
  write(path.join(dir.featureDir, 'tasks.md'), tasks);
  sh(dir.worktree, 'git add -A && git commit -q --allow-empty -m plan');
  w.stop('critic', { unit, gate: 'plan', hash: JSON.parse(w.crew('brief', unit).out).hashes.plan, verdict: 'pass', findings: [] });
  w.type(`/crew:approve plan ${unit}`);
  return dir;
}
