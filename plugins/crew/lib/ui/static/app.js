// The review page. It asks the local server for JSON and draws it. Text from the crew's files is
// always put in with textContent (through h and the Markdown reader), never as HTML.
import { inline, parse } from './md.js';

const $ = (id) => document.getElementById(id);
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid);
  return el;
}

const state = { tabs: {}, docs: {}, log: null, drawn: '', data: null };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const day = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : '');
const seconds = (s) => (s == null ? '' : s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`);
const chip = (kind, text) => h('span', { class: `chip ${kind}` }, text);
const mono = (text) => h('span', { class: 'mono' }, text);
const unitLink = (key, ...kids) => h('a', { href: `#/unit/${key}` }, kids.length ? kids : key);

async function get(path, options) {
  const r = await fetch(path, { cache: 'no-store', ...options });
  const body = (r.headers.get('content-type') ?? '').includes('json') ? await r.json() : await r.text();
  if (r.status === 403) throw new Error('This link no longer works. Open the link that "crew ui" printed when it last started.');
  if (!r.ok) throw new Error(body.error ?? body);
  return body;
}

// ---- Markdown ----
function spans(nodes) {
  return nodes.map((n) => {
    if (n.t === 'text') return n.text;
    if (n.t === 'code') return h('code', {}, n.text);
    if (n.t === 'a') return /^https?:\/\//.test(n.href) ? h('a', { href: n.href, target: '_blank', rel: 'noopener noreferrer' }, spans(n.kids)) : h('span', { class: 'ref', title: n.href }, spans(n.kids));
    return h({ b: 'strong', i: 'em', s: 's' }[n.t], {}, spans(n.kids));
  });
}
const box = (done) => [h('span', { class: `box${done ? ' on' : ''}`, 'aria-hidden': 'true' }), h('span', { class: 'sr' }, done ? 'Done: ' : 'Open: ')];
function listOf(l) {
  return h(l.ordered ? 'ol' : 'ul', { class: l.items.some((i) => i.checked !== null) ? 'tasks' : null },
    l.items.map((i) => h('li', {}, i.checked === null ? null : box(i.checked), h('span', {}, spans(i.inline)), i.sub ? listOf(i.sub) : null)));
}
function md(text) {
  const draw = (b) => {
    if (b.t === 'h') return h(`h${Math.min(b.level + 1, 6)}`, {}, spans(b.inline));
    if (b.t === 'p') return h('p', {}, spans(b.inline));
    if (b.t === 'code') return h('pre', {}, h('code', {}, b.text));
    if (b.t === 'hr') return h('hr');
    if (b.t === 'quote') return h('blockquote', {}, b.blocks.map(draw));
    if (b.t === 'list') return listOf(b);
    return h('div', { class: 'scroll' }, h('table', {},
      h('thead', {}, h('tr', {}, b.head.map((c) => h('th', { scope: 'col' }, spans(c))))),
      h('tbody', {}, b.rows.map((r) => h('tr', {}, r.map((c) => h('td', {}, spans(c))))))));
  };
  return h('div', { class: 'doc' }, parse(text).map(draw));
}

function command(text) {
  const button = h('button', { class: 'copy', onclick: async () => {
    try { await navigator.clipboard.writeText(text); button.textContent = 'Copied'; } catch { button.textContent = 'Select it'; }
    setTimeout(() => { button.textContent = 'Copy'; }, 1600);
  } }, 'Copy');
  return h('div', { class: 'cmd' }, h('code', {}, text), button);
}

// ---- What a step means for the owner ----
const WAIT = {
  'approve-spec': ['Approve the spec', 'warn'], 'approve-plan': ['Approve the plan', 'warn'], merge: ['Merge', 'warn'],
  stuck: ['Stuck in review', 'bad'], clarify: ['Answer questions', 'warn'],
};
const HEADLINE = { 'approve-spec': 'Approve the spec', 'approve-plan': 'Approve the plan and tasks', merge: 'Merge the pull request', stuck: 'Decide how this review ends', clarify: 'Answer the open questions' };
const GATE = { approved: ['ok', 'Approved'], stale: ['warn', 'Changed'], none: ['plain', 'Draft'], missing: ['', 'Not written'] };
const WHO = { analyst: 'the analyst', architect: 'the architect', critic: 'the critic', builder: 'the builder', cli: 'the crew command', lead: 'you, in Claude Code', human: 'you' };
const commandOf = (u) => u.next.command ?? (u.next.step === 'clarify' ? `/crew:go ${u.key}` : null);
// The crew words a step for whoever does it. "clarify" is done by the lead, so the owner gets their own words.
const textOf = (u) => (u.next.step === 'clarify' ? `The spec has ${plural(u.next.questions?.length ?? 0, 'open question')}. Answer ${u.next.questions?.length === 1 ? 'it' : 'them'} in Claude Code, and the analyst writes the answers in.` : u.next.text);
const gateCell = (status) => (GATE[status][0] ? chip(...GATE[status]) : h('span', { class: 'muted' }, GATE[status][1]));

// ---- Board ----
function boardView(b) {
  const waits = b.units.filter((u) => u.waits);
  const rest = b.units.filter((u) => !u.waits);
  const count = (f) => rest.filter(f).length;
  const working = count((u) => !['wait', 'done', 'error'].includes(u.next.step));
  $('where').textContent = b.root;
  if (!b.units.length) {
    return [h('h1', {}, 'No features yet'), h('p', { class: 'muted' }, 'Start one in Claude Code:'), command('/crew:start <what you want>')];
  }
  return [
    h('div', { class: 'head' },
      h('h1', {}, waits.length ? `${plural(waits.length, 'feature')} ${waits.length === 1 ? 'waits' : 'wait'} for you` : 'Nothing waits for you'),
      h('p', { class: 'muted' }, `${plural(b.units.length, 'unit')} in ${plural(b.repos.length, 'repository').replace('repositorys', 'repositories')}. The crew is working on ${working}, ${count((u) => u.next.step === 'wait')} wait for another unit, ${count((u) => u.next.step === 'done')} merged.`)),
    waits.length ? h('section', {}, h('h2', { class: 'label warn-ink' }, 'Waits for you'), h('div', { class: 'cards' }, waits.map(card))) : null,
    rest.length ? h('section', {}, h('h2', { class: 'label' }, waits.length ? 'Everything else' : 'All units'), h('div', { class: 'panel scroll' }, h('table', { class: 'wide' },
      h('thead', {}, h('tr', {}, ['Unit', 'Feature', 'Spec', 'Plan', 'Tasks', 'Now'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, rest.map((u) => h('tr', {},
        h('th', { scope: 'row' }, unitLink(u.key, mono(u.key))),
        h('td', { class: 'strong' }, u.title),
        h('td', {}, gateCell(u.gates.spec)), h('td', {}, gateCell(u.gates.plan)),
        h('td', {}, u.tasks.total ? `${u.tasks.done} of ${u.tasks.total}` : h('span', { class: 'muted' }, 'None')),
        h('td', {}, h('div', {}, u.next.text), WHO[u.next.who] || u.next.who.includes('+') || u.next.who === 'reviewer' ? h('div', { class: 'muted small' }, `Next up: ${WHO[u.next.who] ?? `the ${u.next.who.replaceAll(' + ', ', ')}`}`) : null))))))) : null,
    h('p', { class: 'muted small note' }, 'This page only reads the crew\'s files. Approvals are typed in Claude Code, so the gates work exactly as they do without the page.'),
  ];
}

function card(u) {
  const [badge, kind] = WAIT[u.next.step] ?? ['Waits for you', 'warn'];
  const cmd = commandOf(u);
  return h('article', { class: 'card' },
    h('div', { class: 'row' }, mono(u.key), chip(kind, badge)),
    h('h3', {}, u.title),
    h('p', {}, textOf(u)),
    cmd ? command(cmd) : null,
    h('div', { class: 'actions' },
      u.next.step === 'merge' && u.next.url ? h('a', { class: 'btn primary', href: u.next.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open the pull request') : null,
      unitLink(u.key, u.next.step === 'merge' ? 'See the evidence →' : 'Read the documents and findings →')));
}

// ---- One unit ----
const STAGE = { specify: 0, clarify: 0, 'critique-spec': 0, 'revise-spec': 0, 'approve-spec': 0, plan: 1, 'critique-plan': 1, 'revise-plan': 1, 'approve-plan': 1, build: 2, sync: 3, check: 3, 'fix-checks': 3, review: 3, 'fix-review': 3, stuck: 3, ship: 4, merge: 4, done: 5 };
function stageOf(u) {
  if (u.next.step in STAGE) return STAGE[u.next.step];
  if (u.next.step === 'commit') return { analyst: 0, architect: 1 }[u.next.who] ?? 2;
  return u.gates.plan === 'approved' ? 2 : u.gates.spec === 'approved' ? 1 : 0;
}
function rail(u) {
  const at = stageOf(u);
  const names = ['Spec', 'Plan', u.tasks.total ? `Build, ${u.tasks.done} of ${u.tasks.total}` : 'Build', 'Checks and reviews', 'Pull request'];
  return h('ol', { class: 'rail' }, names.map((name, i) => h('li', { class: i < at ? 'done' : i === at ? (u.next.step === 'stuck' ? 'stuck' : 'now') : '', 'aria-current': i === at ? 'step' : null },
    i < at ? `${name} ✓` : name)));
}

function defaultTab(u) {
  const s = u.next.step;
  if (['review', 'fix-review', 'stuck'].includes(s)) return 'findings';
  if (['check', 'fix-checks'].includes(s)) return 'checks';
  if (['ship', 'merge', 'done'].includes(s) && u.pullRequest) return 'pr';
  if (s === 'build') return 'tasks';
  return 'docs';
}

function docsTab(u) {
  if (!u.documents.length) return h('p', { class: 'muted' }, 'No documents yet. The analyst writes the spec first.');
  const wanted = state.docs[u.key] ?? (stageOf(u) >= 1 && u.documents.some((d) => d.name === 'plan.md') && u.next.step !== 'plan' ? 'plan.md' : 'spec.md');
  const doc = u.documents.find((d) => d.name === wanted) ?? u.documents[0];
  const status = doc.covers && u.approvals[doc.covers].status;
  return [
    h('div', { class: 'pills', role: 'group', 'aria-label': 'Documents' }, u.documents.map((d) => h('button', { class: `pill${d === doc ? ' on' : ''}`, 'data-k': `doc:${d.name}`, 'aria-pressed': String(d === doc), onclick: () => { state.docs[u.key] = d.name; draw(); } }, d.name))),
    h('div', { class: 'row wrap' }, mono(`specs/${u.feature}/${doc.name}`),
      doc.covers ? chip(status === 'approved' ? 'ok' : status === 'stale' ? 'warn' : 'plain', status === 'approved' ? `Approved with the ${doc.covers}` : status === 'stale' ? `Changed since you approved the ${doc.covers}` : `Part of the ${doc.covers} you approve`) : chip('plain', 'Not part of an approval')),
    doc.name.endsWith('.md') ? md(doc.text) : h('pre', {}, h('code', {}, doc.text)),
    doc.cut ? h('p', { class: 'muted small' }, 'This file is long. The page shows its beginning; open the file for the rest.') : null,
  ];
}

function tasksTab(u) {
  if (!u.tasks.list.length) return h('p', { class: 'muted' }, 'No tasks yet. The architect writes them with the plan.');
  const phases = [...new Set(u.tasks.list.map((t) => t.phase))];
  return phases.map((p) => {
    const list = u.tasks.list.filter((t) => t.phase === p);
    return h('div', { class: 'phase' },
      h('h3', {}, p, h('span', { class: 'muted small' }, ` · ${list.filter((t) => t.done).length} of ${list.length} done`)),
      h('ul', { class: 'tasks' }, list.map((t) => h('li', {}, box(t.done), h('span', {}, mono(t.id), ' ', spans(inline(t.title)), t.deferred ? [' ', chip('plain', `Left for later: ${t.deferred}`)] : null)))));
  });
}

const SEVERITY = { blocker: 'bad', major: 'bad', minor: 'plain' };
function verdictBlock(u, v, round, all) {
  const later = all.find((x) => x.at > v.at);
  const answers = v.verdict !== 'changes' ? [] : u.answers.filter((a) => a.gate === v.gate && a.target === v.target && a.at > v.at && (!later || a.at < later.at));
  return h('div', { class: 'round' },
    h('div', { class: 'row wrap' }, h('strong', {}, `Round ${round}`), chip(v.verdict === 'pass' ? 'ok' : 'bad', v.verdict === 'pass' ? 'Passed' : 'Changes asked'),
      h('span', { class: 'muted small' }, `${when(v.at)} · ${v.gate === 'code' ? 'commit' : 'version'} ${v.target}${v.current ? '' : ', since changed'}`)),
    v.summary ? h('p', {}, v.summary) : null,
    v.findings.map((f) => h('div', { class: 'finding' },
      h('div', { class: 'row wrap' }, chip(SEVERITY[f.severity] ?? 'plain', f.severity ?? 'note'), f.where ? mono(f.where) : null),
      h('div', {}, f.what))),
    answers.map((a) => h('div', { class: 'answer' }, h('strong', {}, 'The writer\'s answer: '), a.text)));
}
function findingsTab(u) {
  const groups = [
    ...['reviewer', 'tester', 'security'].map((role) => ({ role, gate: 'code', name: role.charAt(0).toUpperCase() + role.slice(1), needed: u.reviews.includes(role) })),
    { role: 'critic', gate: 'plan', name: 'Critic, on the plan', needed: true }, { role: 'critic', gate: 'spec', name: 'Critic, on the spec', needed: true },
  ].map((g) => ({ ...g, verdicts: u.verdicts.filter((v) => v.role === g.role && v.gate === g.gate) })).filter((g) => g.verdicts.length || (g.gate === 'code' && g.needed && stageOf(u) >= 3));
  if (!groups.length) return h('p', { class: 'muted' }, 'No critic or reviewer has reported yet.');
  return groups.map((g) => {
    const last = g.verdicts.at(-1);
    const now = last?.current ? (last.verdict === 'pass' ? chip('ok', 'Passed') : chip('bad', `Changes asked · round ${g.verdicts.length}`)) : chip('plain', last ? 'Has not seen this version' : 'Has not reported yet');
    return h('section', { class: 'group' }, h('div', { class: 'row wrap between' }, h('h3', {}, g.name), now),
      g.verdicts.map((v, i) => verdictBlock(u, v, i + 1, g.verdicts)).reverse());
  });
}

function checksTab(u) {
  const open = async (name) => { state.log = { key: u.key, name, text: 'Reading…' }; draw(); try { state.log.text = await get(`/api/log?key=${encodeURIComponent(u.key)}&name=${encodeURIComponent(name)}`); } catch (e) { state.log.text = e.message; } draw(); };
  const result = (c) => (c.state === 'none' ? chip('plain', 'Not run on this commit') : c.state === 'failed' ? chip('bad', 'Failed') : chip('ok', c.failures ? `Passed after ${plural(c.failures, 'failed run')}` : 'Passed'));
  const log = state.log?.key === u.key ? state.log : null;
  return [
    h('p', { class: 'muted' }, `For commit ${u.commit}. A new commit starts the checks again.`),
    h('div', { class: 'scroll framed' }, h('table', { class: 'wide mid' },
      h('thead', {}, h('tr', {}, ['Check', 'Runs', 'Result', 'Time', 'Log'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, u.checks.map((c) => h('tr', {},
        h('th', { scope: 'row' }, c.name), h('td', {}, c.stage === 'ship' ? 'Once, before the push' : 'After each phase'),
        h('td', {}, result(c)), h('td', {}, seconds(c.seconds)),
        h('td', {}, c.logs.length ? h('button', { class: 'link', 'data-k': `log:${c.name}`, onclick: () => open(c.logs.at(-1).name) }, 'Open the log') : null)))))),
    log ? h('div', { class: 'log' }, h('div', { class: 'row between' }, mono(log.name), h('button', { class: 'link', onclick: () => { state.log = null; draw(); } }, 'Close')), log.text.trim() ? h('pre', { tabindex: '0' }, h('code', {}, log.text)) : h('p', { class: 'muted' }, 'The check printed nothing.')) : null,
  ];
}

function prTab(u) {
  const pr = u.pullRequest;
  const text = `${pr.title}\n\n${pr.body}`;
  const copy = h('button', { class: 'btn', onclick: async () => { try { await navigator.clipboard.writeText(text); copy.textContent = 'Copied'; } catch { copy.textContent = 'Could not copy'; } setTimeout(() => { copy.textContent = 'Copy the text'; }, 1600); } }, 'Copy the text');
  return [
    h('div', { class: 'row wrap between' }, h('h3', {}, pr.title), h('div', { class: 'actions' }, copy, pr.url ? h('a', { class: 'btn primary', href: pr.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open the pull request') : null)),
    pr.pushedAt ? h('p', { class: 'muted' }, `Pushed on ${when(pr.pushedAt)}.`) : h('p', { class: 'muted' }, 'Not pushed yet. This is the text the pull request will get.'),
    md(pr.body),
  ];
}

function criticNote(u) {
  const gate = { 'approve-spec': 'spec', 'approve-plan': 'plan' }[u.next.step];
  if (!gate) return null;
  const all = u.verdicts.filter((v) => v.role === 'critic' && v.gate === gate);
  const last = all.findLast((v) => v.current);
  const open = last?.verdict === 'changes' ? last.findings.length : 0;
  const text = last?.verdict === 'pass' ? 'The critic passed this version.'
    : last ? `The critic still asks for changes after ${plural(all.length, 'round')}: ${plural(open, 'finding')} open. You decide.`
      : all.length ? 'The critic has not seen this version. Its findings are about an earlier one.' : 'The critic has not looked at this yet.';
  return h('div', { class: `notice ${last?.verdict === 'pass' ? 'ok' : 'warn'}` }, text, ' ',
    all.length ? h('button', { class: 'link', onclick: () => { state.tabs[u.key] = 'findings'; draw(); } }, 'See the findings') : null);
}

function aside(u) {
  const cmd = commandOf(u);
  const approval = (g, name) => {
    const a = u.approvals[g];
    const line = a.status === 'approved' ? `Approved by ${a.by} on ${day(a.at)}` : a.status === 'stale' ? `Changed since ${a.by} approved it on ${day(a.at)}` : a.status === 'none' ? 'Not approved yet' : 'Not written yet';
    return h('div', { class: 'approval' }, h('div', { class: 'row between' }, h('strong', {}, name), gateCell(a.status)), h('div', { class: 'small' }, line),
      a.files.length ? h('div', { class: 'mono small files' }, a.files.join('\n')) : null, a.hash ? h('div', { class: 'muted small' }, `Version ${a.hash}`) : null);
  };
  return h('aside', {},
    h('div', { class: 'panel pad' },
      h('h2', { class: `label ${u.waits ? 'warn-ink' : ''}` }, u.waits ? 'Waits for you' : 'Now'),
      h('div', { class: 'headline' }, HEADLINE[u.next.step] ?? textOf(u)),
      HEADLINE[u.next.step] ? h('p', {}, textOf(u)) : null,
      u.next.questions ? h('ul', {}, u.next.questions.map((q) => h('li', {}, q))) : null,
      criticNote(u),
      cmd && u.waits ? [h('p', { class: 'muted small' }, 'Type this in Claude Code:'), command(cmd)] : null,
      ['approve-spec', 'approve-plan'].includes(u.next.step) ? h('p', { class: 'muted small' }, 'To ask for changes instead, tell Claude what to change. The writer revises and the critic looks again.') : null,
      u.next.step === 'stuck' ? h('p', { class: 'muted small' }, `The crew stops after ${plural(u.maxRounds, 'round')}. Tell Claude how to settle it, or type the command to give it ${u.maxRounds} more.`) : null,
      u.next.step === 'merge' && u.next.url ? h('a', { class: 'btn primary', href: u.next.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open the pull request') : null,
      !u.waits && WHO[u.next.who] ? h('p', { class: 'muted small' }, `Next up: ${WHO[u.next.who]}.`) : null),
    h('div', { class: 'panel pad' }, h('h2', { class: 'sub' }, 'Your approvals'), approval('spec', 'Spec'), approval('plan', 'Plan and tasks'),
      h('p', { class: 'muted small' }, 'If one of these files changes, its approval lapses.')),
    u.sameFeature.length ? h('div', { class: 'panel pad' }, h('h2', { class: 'sub' }, 'Same feature elsewhere'), u.sameFeature.map((x) => h('p', {}, unitLink(x.key, mono(x.key)), ` ${x.text}`))) : null,
    h('div', { class: 'panel pad' }, h('h2', { class: 'sub' }, 'Where it lives'), h('div', { class: 'mono small files' }, u.worktree),
      h('p', { class: 'muted small' }, `Branch ${u.branch}, into ${u.base}${u.changedFiles == null ? '' : `. ${plural(u.changedFiles, 'file')} changed`}.`)));
}

function unitView(u) {
  $('where').replaceChildren(h('a', { href: '#/' }, '← All features'));
  const tabs = [['docs', 'Documents', docsTab], ['tasks', u.tasks.total ? `Tasks · ${u.tasks.done} of ${u.tasks.total}` : 'Tasks', tasksTab],
    ['findings', 'Findings', findingsTab], ['checks', 'Checks', checksTab], ...(u.pullRequest ? [['pr', 'Pull request', prTab]] : [])];
  const id = tabs.some(([t]) => t === state.tabs[u.key]) ? state.tabs[u.key] : defaultTab(u);
  return [
    h('div', { class: 'head' }, h('div', { class: 'mono' }, `${u.key} · ${u.branch} · commit ${u.commit}`), h('h1', {}, u.title)),
    rail(u),
    h('div', { class: 'split' },
      h('section', { class: 'panel main' },
        h('div', { class: 'tabs', role: 'tablist', onkeydown: (e) => {
          const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
          if (!step) return;
          const to = tabs[(tabs.findIndex(([t]) => t === id) + step + tabs.length) % tabs.length][0];
          state.tabs[u.key] = to; draw();
          document.querySelector(`[data-k="tab:${to}"]`)?.focus();
        } }, tabs.map(([t, name]) => h('button', { role: 'tab', 'data-k': `tab:${t}`, 'aria-selected': String(t === id), tabindex: t === id ? '0' : '-1', class: t === id ? 'on' : '', onclick: () => { state.tabs[u.key] = t; draw(); } }, name))),
        h('div', { class: 'body', role: 'tabpanel' }, tabs.find(([t]) => t === id)[2](u))),
      aside(u)),
  ];
}

// ---- Loading and drawing ----
const route = () => { const m = location.hash.match(/^#\/unit\/(.+)$/); return m ? decodeURIComponent(m[1]) : null; };
function draw() {
  const { data, error, key } = state;
  const view = error ? [h('div', { class: 'panel pad' }, h('h1', {}, 'The page could not read the crew\'s files'), h('p', {}, error))] : key ? unitView(data) : boardView(data);
  // A redraw builds new elements, so the keyboard focus is handed to the new copy of the control it was on.
  const focused = document.activeElement?.dataset?.k;
  $('app').replaceChildren(...view.flat().filter(Boolean));
  if (focused) [...document.querySelectorAll('[data-k]')].find((e) => e.dataset.k === focused)?.focus({ preventScroll: true });
  const tab = document.querySelector('.tabs .on');
  if (tab) tab.parentElement.scrollLeft = Math.max(0, tab.offsetLeft - 24);
  document.title = key && !error ? `${data.key} ${data.title} · spec-crew` : 'spec-crew review';
}
async function load(force) {
  const key = route();
  let data = null;
  let error = null;
  try { data = await get(key ? `/api/unit?key=${encodeURIComponent(key)}` : '/api/board'); } catch (e) { error = e.message; }
  if (key !== route()) return;
  const drawn = JSON.stringify([key, data, error]);
  $('fresh').textContent = `Read-only · read at ${new Date().toLocaleTimeString()}`;
  if (!force && drawn === state.drawn) return;
  Object.assign(state, { drawn, data, error, key });
  draw();
}

addEventListener('hashchange', () => { scrollTo(0, 0); load(true); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
setInterval(() => { if (!document.hidden) load(); }, 8000);
$('refresh').addEventListener('click', async () => {
  const b = $('refresh');
  b.disabled = true; b.textContent = 'Fetching…';
  try { await get('/api/fetch', { method: 'POST' }); } catch { /* the board still shows what is on disk */ }
  await load(true);
  b.disabled = false; b.textContent = 'Refresh';
});
load(true);
