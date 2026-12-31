import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { opsApi } from '../backend/ops.mjs';

function database() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE shipsite_events (name TEXT,path TEXT,props TEXT,occurred_at TEXT);
    CREATE TABLE ops_backlinks (url TEXT,status TEXT,checked_at TEXT,http_status INTEGER,created_at TEXT);
    CREATE TABLE ops_snapshots (source TEXT,payload TEXT,updated_at TEXT);
    CREATE TABLE pay_orders (status TEXT,amount_usd REAL,created_at TEXT,updated_at TEXT);
  `);
  sqlite.prepare('INSERT INTO shipsite_events VALUES (?,?,?,?)').run('page_view','/','{}',new Date().toISOString());
  return { prepare(sql) {
    const statement = sqlite.prepare(sql);
    let values = [];
    const wrapper = {
      bind(...args) { values = args; return wrapper; },
      async all() {
        const named = Object.fromEntries(values.map((v,i) => ['?' + (i+1),v]));
        return { results: values.length ? statement.all(named) : statement.all() };
      },
      async run() {
        const named = Object.fromEntries(values.map((v,i) => ['?' + (i+1),v]));
        return values.length ? statement.run(named) : statement.run();
      }
    };
    return wrapper;
  }};
}
const request = () => new Request('https://subtitlemerger.online/api/ops/dashboard?days=7');
test('dashboard denies anonymous and non-admin users', async () => {
  const env = { OPS_ADMIN_EMAIL: 'owner@example.org', DB: database() };
  assert.equal((await opsApi(request(), env, null)).status, 401);
  assert.equal((await opsApi(request(), env, {email:'other@example.org'})).status, 403);
  assert.equal((await opsApi(request(), {...env,OPS_ADMIN_EMAIL:''}, {email:'owner@example.org'})).status, 503);
});
test('dashboard aggregates real event rows for admin', async () => {
  const r = await opsApi(request(), { OPS_ADMIN_EMAIL:'owner@example.org', DB:database() }, {email:'owner@example.org'});
  assert.equal(r.status,200);
  const data = await r.json();
  assert.equal(data.events.find(e=>e.name==='page_view').n,1);
  assert.equal(data.orders.n,0);
});
test('backlink registration rejects cross-origin requests', async () => {
  const req = new Request('https://subtitlemerger.online/api/ops/dashboard', {method:'POST',headers:{Origin:'https://evil.example','Content-Type':'application/json'},body:JSON.stringify({url:'https://example.org/page'})});
  assert.equal((await opsApi(req,{OPS_ADMIN_EMAIL:'owner@example.org',DB:database()},{email:'owner@example.org'})).status,403);
});
