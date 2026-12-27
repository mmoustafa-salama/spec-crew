// The review page: a small HTTP server on 127.0.0.1 that shows the crew's files.
//
// Who can use it: only this computer (loopback), and only a browser that holds the token printed at start.
// - The token is exchanged once for an HttpOnly, SameSite=Strict cookie.
// - The Host header must be 127.0.0.1 or localhost on this port, which stops DNS rebinding.
// - It reads. The one thing it can start is "git fetch", so that a merged pull request shows.
//   There is no route that approves, records evidence or touches a worktree.
import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { loadConfig } from '../config.mjs';
import { CrewError, tryGit } from '../util.mjs';
import { board, log, unit } from './data.mjs';

const COOKIE = 'crew_ui';
const STATIC = path.join(import.meta.dirname, 'static');
const FILES = { '/': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/md.js': ['md.js', 'text/javascript; charset=utf-8'], '/app.css': ['app.css', 'text/css; charset=utf-8'] };
const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
};

const same = (a, b) => typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const cookieOf = (req) => (req.headers.cookie ?? '').split(';').map((c) => c.trim().split('=')).find(([k]) => k === COOKIE)?.[1];

export async function startUi({ root, port = 4795, open = true, say = console.log }) {
  const token = randomBytes(24).toString('hex');
  let hosts = new Set();
  const send = (res, status, body, type = 'application/json; charset=utf-8', extra = {}) => {
    res.writeHead(status, { ...HEADERS, 'Content-Type': type, ...extra });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };

  function handle(req, res) {
    if (!hosts.has(req.headers.host)) return send(res, 403, { error: 'This page answers on 127.0.0.1 only.' });
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (!same(cookieOf(req), token)) {
      if (req.method === 'GET' && url.pathname === '/' && same(url.searchParams.get('token'), token)) {
        // The token leaves the address bar and the history at once.
        return send(res, 303, '', 'text/plain', { Location: '/', 'Set-Cookie': `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/` });
      }
      return send(res, 403, 'Open the link that "crew ui" printed when it started. A link from an earlier start no longer works.', 'text/plain; charset=utf-8');
    }
    if (req.method === 'POST' && url.pathname === '/api/fetch') {
      if (req.headers.origin && !(URL.canParse(req.headers.origin) && hosts.has(new URL(req.headers.origin).host))) return send(res, 403, { error: 'Wrong origin' });
      const config = loadConfig(root);
      for (const r of Object.values(config.repos)) tryGit(r.path, 'fetch', '-q', r.remote);
      return send(res, 200, { ok: true });
    }
    if (req.method !== 'GET') return send(res, 405, { error: 'This page only reads.' });
    if (FILES[url.pathname]) return send(res, 200, fs.readFileSync(path.join(STATIC, FILES[url.pathname][0]), 'utf8'), FILES[url.pathname][1]);
    const key = url.searchParams.get('key') ?? '';
    if (url.pathname === '/api/board') return send(res, 200, board(loadConfig(root)));
    if (url.pathname === '/api/unit') { const u = unit(loadConfig(root), key); return u ? send(res, 200, u) : send(res, 404, { error: `No unit "${key}"` }); }
    if (url.pathname === '/api/log') { const text = log(loadConfig(root), key, url.searchParams.get('name') ?? ''); return text === null ? send(res, 404, { error: 'No such log' }) : send(res, 200, text, 'text/plain; charset=utf-8'); }
    return send(res, 404, { error: 'Not found' });
  }

  const server = createServer((req, res) => {
    try { handle(req, res); } catch (e) {
      if (!res.headersSent) send(res, e instanceof CrewError ? 400 : 500, { error: e instanceof CrewError ? e.message : 'The page could not read this. Run "crew status" for the reason.' });
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', (e) => reject(e.code === 'EADDRINUSE' ? new CrewError(`Port ${port} is in use. Another "crew ui" may be running; or pick one with --port.`) : e));
    server.listen(port, '127.0.0.1', resolve);
  });
  const at = server.address().port;
  hosts = new Set([`127.0.0.1:${at}`, `localhost:${at}`]);
  const link = `http://127.0.0.1:${at}/?token=${token}`;
  say(`Review page: ${link}`);
  say('Only this computer can reach it. The link carries an access token, so do not share it. Stop the page with Ctrl+C.');
  if (open) spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [link], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  return { link, port: at, close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(done); }) };
}
