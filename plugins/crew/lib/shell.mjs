/**
 * Splits a shell command into simple commands. It is a reader for the guard, not a shell: good enough
 * to see what an agent plainly asks for. What it misses is caught later, because `crew ship` checks
 * the evidence itself.
 */
export function parseCommands(input) {
  const text = stripHeredocs(input);
  const out = [];
  let cmd = { words: [], redirects: [] };
  let word = null;
  let redirect = false;
  const endWord = () => {
    if (word === null) return;
    if (redirect) cmd.redirects.push(word); else cmd.words.push(word);
    word = null; redirect = false;
  };
  const endCmd = () => { endWord(); redirect = false; if (cmd.words.length || cmd.redirects.length) out.push(cmd); cmd = { words: [], redirects: [] }; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'") { const j = text.indexOf("'", i + 1); const end = j < 0 ? text.length : j; word = (word ?? '') + text.slice(i + 1, end); i = end; }
    else if (c === '"') {
      word ??= '';
      for (i++; i < text.length && text[i] !== '"'; i++) { if (text[i] === '\\' && '"\\$`\n'.includes(text[i + 1])) i++; word += text[i]; }
    } else if (c === '\\') { i++; if (text[i] !== '\n') word = (word ?? '') + (text[i] ?? ''); }
    else if (c === '#' && word === null) { while (i < text.length && text[i] !== '\n') i++; endCmd(); }
    else if (c === '>') {
      if (word !== null && /^[0-9]$/.test(word)) word = null;
      endWord();
      if (text[i + 1] === '>' || text[i + 1] === '|') i++;
      if (text[i + 1] === '&') { i++; while (/[0-9-]/.test(text[i + 1] ?? '')) i++; } else redirect = true;
    } else if (c === '&' && text[i + 1] === '>') { endWord(); }
    else if (c === '$' && text[i + 1] === '(') { i++; endCmd(); }
    else if (';|&\n()`'.includes(c)) endCmd();
    else if (/\s/.test(c)) endWord();
    else word = (word ?? '') + c;
  }
  endCmd();
  return out.flatMap(unwrap);
}

function stripHeredocs(text) {
  const lines = text.split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i]);
    for (const m of lines[i].matchAll(/<<-?\s*(['"]?)([A-Za-z_]\w*)\1/g)) {
      const j = lines.findIndex((l, k) => k > i && l.trim() === m[2]);
      if (j > 0) i = j;
    }
  }
  return out.join('\n').replace(/<<-?\s*(['"]?)([A-Za-z_]\w*)\1/g, ' ');
}

/** Drops VAR=x, env, sudo and the like, and looks inside `bash -c "..."`. */
function unwrap(cmd) {
  const w = [...cmd.words];
  while (w.length && (/^[A-Za-z_]\w*=/.test(w[0]) || ['env', 'sudo', 'command', 'time', 'nohup', 'exec', 'then', 'do', 'else', 'if', 'while', '!', '{'].includes(w[0]))) w.shift();
  // Programs that run another one: skip their own options and numbers to reach it.
  while (/(^|\/)(g?timeout|nice|xargs)$/.test(w[0] ?? '')) { w.shift(); while (/^(-|\d+(\.\d+)?[smhd]?$|\{\}$)/.test(w[0] ?? '')) w.shift(); }
  const c = { ...cmd, words: w };
  if (/(^|\/)(ba|z|da)?sh$/.test(w[0] ?? '')) {
    const i = w.findIndex((x) => /^-\w*c$/.test(x));
    if (i > 0 && w[i + 1]) return [c, ...parseCommands(w[i + 1])];
  }
  return [c];
}

/** { sub, args, dir } of a git command, skipping global options such as `-C dir`. */
export function gitCall(words) {
  if (!/(^|\/)git$/.test(words[0] ?? '')) return null;
  let dir = null;
  let noHooks = false;
  let i = 1;
  for (; i < words.length && words[i].startsWith('-'); i++) {
    if (words[i] === '-C') dir = words[++i];
    else if (words[i] === '-c') noHooks ||= /^core\.hookspath=/i.test(words[++i] ?? '');
    else if (['--git-dir', '--work-tree', '--namespace'].includes(words[i])) i++;
  }
  return { sub: words[i] ?? '', args: words.slice(i + 1), dir, noHooks };
}

/** The files of `sed -i` or `perl -i`: everything that is neither an option nor the script. */
function editedFiles(args) {
  const files = [];
  let script = false;
  for (let i = 0; i < args.length; i++) {
    if (/^-\w*[ef]$/.test(args[i])) { script = true; i++; } else if (/^--(expression|file)=/.test(args[i])) script = true;
    else if (args[i] && !args[i].startsWith('-')) files.push(args[i]);
  }
  return script ? files : files.slice(1);
}

/** Files a simple command plainly writes: redirects, tee, sed -i, cp, mv, rm and similar. */
export function writeTargets({ words, redirects }) {
  const name = (words[0] ?? '').split('/').pop();
  const args = words.slice(1);
  const files = args.filter((a) => a && !a.startsWith('-'));
  const out = redirects.filter((r) => !/^\/dev\//.test(r));
  if (['tee', 'rm', 'truncate', 'touch', 'unlink'].includes(name)) out.push(...files);
  if (name === 'mv') out.push(...files);
  if (['cp', 'install', 'ln', 'rsync'].includes(name) && files.length) out.push(files.at(-1));
  if ((name === 'sed' && args.some((a) => /^(-[a-zA-Z]*i|--in-place)/.test(a))) || (name === 'perl' && args.some((a) => /^-\w*i/.test(a)))) out.push(...editedFiles(args));
  if (name === 'dd') out.push(...args.filter((a) => a.startsWith('of=')).map((a) => a.slice(3)));
  return out;
}
