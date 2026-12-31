import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, chmod } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { opsApi, collectOps } from '../../backend/ops.mjs';
import { handleConnections, syncConnectors } from './connectors.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const state = join(homedir(), 'site-growth-reports/subtitlemerger');
await mkdir(state, { recursive: true, mode: 0o700 });
const dbPath = join(state, 'dashboard.sqlite');
const local = new DatabaseSync(dbPath);
await chmod(dbPath, 0o600);
local.exec(await readFile(join(root, 'migrations/0005_ops_dashboard.sql'), 'utf8'));
const run = promisify(execFile);
const literal = value => value == null ? 'NULL' : typeof value === 'number' ? String(value) : "'" + String(value).replaceAll("'", "''") + "'";
let pending = [], scheduled = false, chain = Promise.resolve();
function remote(sql) {
  return new Promise((resolve, reject) => {
    pending.push({ sql, resolve, reject });
    if (!scheduled) { scheduled = true; queueMicrotask(flush); }
  });
}
function flush() {
  const batch = pending; pending = []; scheduled = false;
  chain = chain.catch(() => {}).then(async () => {
    try {
      const { stdout } = await run(process.execPath, [
        join(root, 'node_modules/wrangler/bin/wrangler.js'), 'd1', 'execute',
        'bilingual-subtitle-merger-production', '--remote', '--env', 'production', '--json',
        '--command', batch.map(x => x.sql).join(';') + ';'
      ], { cwd: root, timeout: 90000, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
      const results = JSON.parse(stdout);
      if (results.length !== batch.length || results.some(r => !r.success)) throw new Error('D1 query failed');
      batch.forEach((item, i) => item.resolve({ results: results[i].results || [] }));
    } catch (e) { batch.forEach(item => item.reject(e)); }
  });
}
const database = {
  prepare(sql) {
    let args = [];
    const isLocal = /\bops_(backlinks|snapshots)\b/.test(sql);
    const statement = {
      bind(...values) { args = values; return statement; },
      async all() {
        if (isLocal) {
          const named = Object.fromEntries(args.map((v, i) => ['?' + (i + 1), v]));
          const stmt = local.prepare(sql);
          return { results: args.length ? stmt.all(named) : stmt.all() };
        }
        if (!/^\s*SELECT\b/i.test(sql)) throw new Error('Remote writes are disabled');
        return remote(sql.replace(/\?(\d+)/g, (_, n) => literal(args[Number(n) - 1])));
      },
      async run() {
        if (!isLocal) throw new Error('Remote writes are disabled');
        const named = Object.fromEntries(args.map((v, i) => ['?' + (i + 1), v]));
        const stmt = local.prepare(sql);
        return args.length ? stmt.run(named) : stmt.run();
      }
    };
    return statement;
  }
};
const env = { DB: database, OPS_ADMIN_EMAIL: 'local@localhost', GSC_SERVICE_ACCOUNT_JSON: process.env.GSC_SERVICE_ACCOUNT_JSON, GSC_SITE_URL: process.env.GSC_SITE_URL };
const user = { email: 'local@localhost' };
const files = { '/ops/': ['index.html','text/html; charset=utf-8'], '/ops/app.js': ['app.js','text/javascript; charset=utf-8'], '/ops/style.css': ['style.css','text/css; charset=utf-8'], '/ops/connections/': ['connections.html','text/html; charset=utf-8'], '/ops/connections.js': ['connections.js','text/javascript; charset=utf-8'] };
const port = Number(process.env.GROWTH_PORT || 4317);
const server = http.createServer(async (req, res) => {
  const host = req.headers.host;
  if (![ '127.0.0.1:' + port, 'localhost:' + port ].includes(host)) { res.writeHead(403).end(); return; }
  const url = new URL(req.url, 'http://' + host);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'");
  try {
    if (await handleConnections(req, res, url, database)) return;
    if (url.pathname === '/' && req.method === 'GET') { res.writeHead(302, { Location: '/ops/' }).end(); return; }
    const file = files[url.pathname];
    if (file && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': file[1] }).end(await readFile(join(root, 'scripts/growth/dashboard', file[0]))); return;
    }
    if (url.pathname === '/api/ops/dashboard' && ['GET','POST'].includes(req.method)) {
      let body = '';
      for await (const chunk of req) { body += chunk; if (body.length > 4096) { res.writeHead(413).end(); return; } }
      const request = new Request(url, { method: req.method, headers: req.headers, ...(req.method === 'POST' ? { body } : {}) });
      const response = await opsApi(request, env, user);
      res.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text()); return;
    }
    res.writeHead(404).end();
  } catch (error) {
    console.error('Dashboard request failed:', error.message);
    res.writeHead(503, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'data_unavailable' }));
  }
});
server.listen(port, '127.0.0.1', () => console.log('Local dashboard: http://127.0.0.1:' + port + '/ops/'));
const refresh = () => collectOps(env).catch(error => console.error('Local collection failed:', error.message));
refresh();
setInterval(refresh, 24 * 60 * 60 * 1000).unref();
const refreshSources = () => syncConnectors(database).catch(() => console.error('Local source synchronization failed'));
refreshSources();
setInterval(refreshSources, 6 * 60 * 60 * 1000).unref();
