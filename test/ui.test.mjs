import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { startUi } from '../plugins/crew/lib/ui/server.mjs';
import { inline, parse } from '../plugins/crew/lib/ui/static/md.js';
import { SPEC, approveAll, sh, workspace, write } from './workspace.mjs';

/** One request to the page, with full control of the headers (fetch would not let a test set Host). */
function ask(ui, url, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: ui.port, path: url, method, headers }, (res) => {
      let body = '';
      res.setEncoding('utf8').on('data', (c) => { body += c; }).on('end', () => resolve({ status: res.statusCode, headers: res.headers, body, json: () => JSON.parse(body) }));
    });
    req.on('error', reject).end();
  });
}
async function page(t, w) {
  const said = [];
  const ui = await startUi({ root: w.root, port: 0, open: false, say: (line) => said.push(line) });
  t.after(ui.close);
  const first = await ask(ui, new URL(ui.link).pathname + new URL(ui.link).search);
  const cookie = first.headers['set-cookie'][0].split(';')[0];
  return { ui, said, first, cookie, get: (url, o = {}) => ask(ui, url, { ...o, headers: { cookie, ...o.headers } }) };
}
/** Every file the crew keeps for its state, with a hash, to prove that reading changed nothing. */
function fingerprint(w, dirs) {
  const files = dirs.flatMap((d) => [path.join(d.featureDir, 'crew.json'), path.join(sh(d.worktree, 'git rev-parse --absolute-git-dir'), 'crew/evidence.json')]);
  return files.map((f) => (fs.existsSync(f) ? createHash('sha256').update(fs.readFileSync(f)).digest('hex') : 'none')).join(' ') + sh(w.root, 'git -C Api status --porcelain; git -C Api worktree list');
}

test('the page is only for the browser that holds the link', async (t) => {
  const w = workspace(); t.after(w.clean);
  const { ui, said, first, cookie, get } = await page(t, w);
  assert.match(said[0], /^Review page: http:\/\/127\.0\.0\.1:\d+\/\?token=[0-9a-f]{48}$/);
  assert.equal(first.status, 303);
  assert.equal(first.headers.location, '/');
  assert.match(first.headers['set-cookie'][0], /HttpOnly; SameSite=Strict/);

  for (const url of ['/', '/api/board', '/app.js', '/?token=wrong', `/?token=${'0'.repeat(48)}`]) assert.equal((await ask(ui, url)).status, 403, url);
  assert.equal((await ask(ui, '/api/board', { headers: { cookie: 'crew_ui=wrong' } })).status, 403);
  // A page on another site that points its own name at 127.0.0.1 sends its own name as Host.
  assert.equal((await ask(ui, '/api/board', { headers: { cookie, host: `evil.example:${ui.port}` } })).status, 403);
  assert.equal((await ask(ui, '/api/board', { headers: { cookie, host: `localhost:${ui.port}` } })).status, 200);

  const home = await get('/');
  assert.equal(home.status, 200);
  assert.match(home.headers['content-security-policy'], /default-src 'none'; script-src 'self'/);
  assert.equal(home.headers['x-content-type-options'], 'nosniff');
  assert.equal(home.headers['cache-control'], 'no-store');
  for (const [url, type] of [['/app.js', 'text/javascript'], ['/md.js', 'text/javascript'], ['/app.css', 'text/css']]) {
    const r = await get(url);
    assert.equal(r.status, 200, url);
    assert.ok(r.headers['content-type'].startsWith(type), url);
  }
  assert.equal((await get('/../cli.mjs')).status, 404);
  assert.equal((await get('/static/app.js')).status, 404);

  const other = await startUi({ root: w.root, port: 0, open: false, say: () => {} });
  t.after(other.close);
  assert.equal((await ask(other, '/api/board', { headers: { cookie } })).status, 403, 'a cookie from one start does not open another');
  await assert.rejects(startUi({ root: w.root, port: ui.port, open: false, say: () => {} }), /Port \d+ is in use/);
});

test('the page shows what the crew recorded and changes none of it', async (t) => {
  const w = workspace(); t.after(w.clean);
  assert.ok(w.crew('start', 'Unit waiting list', '--repo', 'Api,Web').ok);
  const api = JSON.parse(w.crew('brief', 'Api/008').out);
  const web = JSON.parse(w.crew('brief', 'Web/008').out);
  write(path.join(api.featureDir, 'spec.md'), SPEC);
  sh(api.worktree, 'git add -A && git commit -qm spec');
  const hash = JSON.parse(w.crew('brief', 'Api/008').out).hashes.spec;
  w.stop('critic', { unit: 'Api/008', gate: 'spec', hash, verdict: 'changes', summary: 'One gap.', findings: [{ severity: 'major', where: 'spec.md FR-001', what: 'No limit on <b>places</b>' }] });
  assert.ok(w.crew('answer', 'Api/008', '--reason', 'The limit is a plan matter').ok);
  w.stop('critic', { unit: 'Api/008', gate: 'spec', hash, verdict: 'pass', findings: [] });

  const { get } = await page(t, w);
  const before = fingerprint(w, [api, web]);
  const board = (await get('/api/board')).json();
  assert.deepEqual(board.repos, ['Api', 'Web']);
  assert.deepEqual(board.units.map((u) => [u.key, u.next.step, u.waits]), [['Api/008', 'approve-spec', true], ['Web/008', 'wait', false]]);
  assert.equal(board.units[0].title, 'Unit waiting list');
  assert.equal(board.units[0].next.command, '/crew:approve spec Api/008');
  assert.deepEqual(board.units[0].gates, { spec: 'none', plan: 'missing' });

  const u = (await get('/api/unit?key=Api%2F008')).json();
  assert.deepEqual(u.documents.map((d) => [d.name, d.covers]), [['spec.md', 'spec']]);
  assert.equal(u.documents[0].text, SPEC);
  assert.deepEqual(u.approvals.spec, { status: 'none', hash: hash.slice(0, 10), files: ['spec.md'], by: null, at: null });
  assert.deepEqual(u.verdicts.map((v) => [v.role, v.gate, v.verdict, v.current, v.findings.length]), [['critic', 'spec', 'changes', true, 1], ['critic', 'spec', 'pass', true, 0]]);
  assert.equal(u.verdicts[0].findings[0].what, 'No limit on <b>places</b>');
  assert.deepEqual(u.answers.map((a) => [a.gate, a.text]), [['spec', 'The limit is a plan matter']]);
  assert.deepEqual(u.sameFeature.map((x) => x.key), ['Web/008']);
  assert.equal(u.pullRequest, null);
  assert.equal((await get('/api/unit?key=Api%2F999')).status, 404);
  assert.equal((await get('/api/unit')).status, 404);

  // Nothing but "git fetch" can be started from the page.
  for (const [method, url] of [['POST', '/api/board'], ['POST', '/api/approve'], ['PUT', '/api/unit?key=Api%2F008'], ['DELETE', '/api/log'], ['POST', '/']]) {
    const r = await get(url, { method });
    assert.equal(r.status, 405, `${method} ${url}`);
    assert.match(r.body, /only reads/);
  }
  assert.equal((await get('/api/fetch', { method: 'POST', headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await get('/api/fetch', { method: 'POST', headers: { origin: 'null' } })).status, 403);
  assert.equal((await get('/api/fetch')).status, 404, 'a link cannot start the fetch');
  assert.equal((await get('/api/fetch', { method: 'POST' })).status, 200);
  assert.equal(fingerprint(w, [api, web]), before, 'reading the page changed the crew\'s files');
  assert.equal(w.next('Api/008').step, 'approve-spec');

  // The page follows the files: once the owner approves in Claude, the next read shows it.
  w.type('/crew:approve spec Api/008');
  const after = (await get('/api/unit?key=Api%2F008')).json();
  assert.equal(after.approvals.spec.status, 'approved');
  assert.equal(after.approvals.spec.by, 'Owner');
  assert.equal(after.next.step, 'plan');
  assert.equal(after.waits, false);
});

test('checks, logs and the pull request text show for a built unit', async (t) => {
  const w = workspace(); t.after(w.clean);
  w.crew('start', 'Unit waiting list', '--repo', 'Api');
  const d = approveAll(w, 'Api/008');
  write(path.join(d.worktree, 'src/wait.js'), 'export const wait = 1;\n');
  write(path.join(d.worktree, 'src/broken.js'), '');
  assert.ok(w.crew('task', 'done', 'Api/008', 'T001', 'T002', 'T003').ok);
  sh(d.worktree, 'git add -A && git commit -qm build');
  assert.equal(w.crew('check', 'Api/008', '--stage', 'phase').ok, false);

  const { get } = await page(t, w);
  let u = (await get('/api/unit?key=Api%2F008')).json();
  assert.equal(u.next.step, 'fix-checks');
  assert.deepEqual(u.tasks.list.map((x) => [x.id, x.phase, x.done]), [['T001', 'Phase 1: Setup', true], ['T002', 'Phase 2: Waiting list', true], ['T003', 'Phase 2: Waiting list', true]]);
  assert.deepEqual(u.checks.map((c) => [c.name, c.stage, c.state, c.failures]), [['unit', 'phase', 'failed', 1], ['slow', 'ship', 'none', 0]]);
  const name = u.checks[0].logs[0].name;
  assert.equal((await get(`/api/log?key=Api%2F008&name=${name}`)).status, 200);
  for (const bad of ['../evidence.json', '..%2Fevidence.json', '..%2F..%2Fconfig', 'evidence.json', '%2Fetc%2Fhosts', 'x.log%00', '']) {
    assert.equal((await get(`/api/log?key=Api%2F008&name=${bad}`)).status, 404, bad);
  }
  assert.equal((await get(`/api/log?key=Web%2F008&name=${name}`)).status, 404);

  sh(d.worktree, 'git rm -q src/broken.js && git commit -qm fix');
  assert.ok(w.crew('check', 'Api/008', '--stage', 'phase').ok);
  const commit = sh(d.worktree, 'git rev-parse HEAD');
  for (const role of ['reviewer', 'tester']) w.stop(role, { unit: 'Api/008', gate: 'code', commit, verdict: 'pass', findings: [] });
  assert.ok(w.crew('check', 'Api/008', '--stage', 'ship').ok);
  u = (await get('/api/unit?key=Api%2F008')).json();
  assert.equal(u.next.step, 'ship');
  assert.deepEqual(u.checks.map((c) => c.state), ['passed', 'passed']);
  assert.deepEqual(u.reviews, ['reviewer', 'tester']);
  assert.match(u.pullRequest.title, /waiting list/i);
  assert.equal(u.pullRequest.url, null);

  assert.ok(w.crew('ship', 'Api/008').ok);
  u = (await get('/api/unit?key=Api%2F008')).json();
  assert.equal(u.next.step, 'merge');
  assert.equal(u.waits, true);
  assert.match(u.pullRequest.url, /^https:\/\/host\/pr\?s=/);
  assert.equal(u.next.url, u.pullRequest.url);
});

test('the Markdown reader returns data, never markup', () => {
  const kinds = (text) => parse(text).map((b) => b.t);
  assert.deepEqual(kinds('# T\n\ntext\nmore\n\n- a\n- b\n\n```js\n# not a heading\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n> q\n\n---\n'), ['h', 'p', 'list', 'code', 'table', 'quote', 'hr']);
  assert.deepEqual(parse('text\nmore')[0].inline, [{ t: 'text', text: 'text more' }]);
  const [list] = parse('- [ ] T001 open\n- [X] T002 done\n  - sub\n1. not a new list');
  assert.deepEqual(list.items.map((i) => i.checked), [false, true, null]);
  assert.equal(list.items[1].sub.items.length, 1);
  const [table] = parse('| Name | Note |\n| --- | --- |\n| `a\\|b` | x |\n| only |');
  assert.equal(table.rows.length, 2);
  assert.deepEqual(table.rows[1].map((c) => c.length), [1, 0]);
  assert.deepEqual(inline('a **b `c`** [d](https://x.test/y) ~~e~~ *f*').map((n) => n.t), ['text', 'b', 'text', 'a', 'text', 's', 'text', 'i']);
  // Markup an agent wrote stays text, and a script link stays a link for the page to refuse.
  assert.deepEqual(parse('<script>alert(1)</script> <img src=x onerror=y>')[0].inline, [{ t: 'text', text: '<script>alert(1)</script> <img src=x onerror=y>' }]);
  assert.equal(inline('[x](javascript:alert(1))')[0].href, 'javascript:alert(1');
  assert.doesNotThrow(() => parse('|\n|-\n\n- \n\n```\nunclosed'));
});

test('the page puts text in with textContent only', () => {
  const dir = path.resolve(import.meta.dirname, '../plugins/crew/lib/ui/static');
  for (const f of ['app.js', 'md.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(dir, f), 'utf8'), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/, f);
  }
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'index.html'), 'utf8') + fs.readFileSync(path.join(dir, 'app.css'), 'utf8'), /https?:\/\/(?!www\.w3\.org\/2000\/svg)/, 'the page loads nothing from the network');
});
