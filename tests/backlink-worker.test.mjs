import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {syncBacklinks, matchingListing} from '../scripts/growth/backlink-worker.mjs';

test('submits only with configured email, deduplicates and verifies public link', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE ops_snapshots(source TEXT PRIMARY KEY,payload TEXT,updated_at TEXT); CREATE TABLE ops_backlinks(url TEXT PRIMARY KEY,status TEXT,checked_at TEXT,http_status INTEGER,created_at TEXT)');
  let listing, posts = 0;
  const fetcher = async (url, options) => {
    if (url.includes('/l/')) return {ok:true,status:200,text:async()=>'<a href="https://subtitlemerger.online/">Visit</a>'};
    if (options?.method === 'POST') {
      posts++;
      assert.deepEqual(JSON.parse(options.body), {url:'https://subtitlemerger.online/',email:'test@example.com'});
      listing = {id:42,url:'https://subtitlemerger.online/',tier:'free'};
      return {ok:true,json:async()=>({ok:true,listing})};
    }
    return {ok:true,json:async()=>({ok:true,listings:listing?[listing]:[]})};
  };
  assert.equal((await syncBacklinks(db,{},fetcher)).candidates[0].status,'waiting_email');
  assert.equal(posts,0);
  const config = {curlshipEmail:'test@example.com'};
  assert.equal((await syncBacklinks(db,config,fetcher)).candidates[0].linkVerified,true);
  await syncBacklinks(db,config,fetcher);
  assert.equal(posts,1);
  assert.equal(db.prepare('SELECT status FROM ops_backlinks').get().status,'live');
  assert.equal(matchingListing([{url:'https://subtitlemerger.online.evil.example/'}]),undefined);
  db.close();
});
