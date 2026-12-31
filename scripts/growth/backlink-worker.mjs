import { DatabaseSync } from 'node:sqlite';
import { mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const site = 'https://subtitlemerger.online/';
const state = join(homedir(), 'site-growth-reports/subtitlemerger');
// Submission pages are for review. Only CurlShip documents an automated submission API.
export const candidates = [
  { name:'CurlShip', url:'https://curlship.com/', method:'api' },
  { name:'Stepthrough', url:'https://ynteractive.com/content/ai-tools/submit', method:'manual' },
  { name:'Weird Web Tools', url:'https://www.weirdwebtools.com/submit', method:'manual' },
  { name:'Toolfitr', url:'https://www.toolfitr.com/submit-tool/', method:'manual' },
  { name:'The Tool Directory', url:'https://thetooldirectory.com/submit-a-tool/', method:'manual' },
  { name:'FreeNoSignup', url:'https://freenosignup.com/submit/', method:'manual' },
  { name:'Ignlab', url:'https://launch.ignlab.net/submit.html', method:'manual' },
  { name:'TechTools', url:'https://techtools.cz/tools/launchpad/', method:'manual' },
  { name:'ManyTools', url:'https://manytools.com/submit-tool/', method:'manual' },
  { name:'NoSignupTools', url:'https://nosignuptools.com/submit', method:'manual' },
  { name:'NoLogin Tools', url:'https://nologin.tools/submit', method:'manual' },
  { name:'AlternativeTo', url:'https://alternativeto.net/faq/', method:'manual' },
  { name:'SaaSHub', url:'https://www.saashub.com/services/submit', method:'manual' }
];
export function matchingListing(listings, target = site) {
  const host = new URL(target).hostname.replace(/^www\./,'');
  return (listings || []).find(item => {
    try { return new URL(item.url).hostname.replace(/^www\./,'') === host; } catch { return false; }
  });
}
async function requestJson(url, options = {}, fetcher = fetch) {
  const response = await fetcher(url, { ...options, signal:AbortSignal.timeout(25000) });
  if (!response.ok) throw Error('http_' + response.status);
  return response.json();
}
export async function syncBacklinks(db, config = {}, fetcher = fetch) {
  const previous = db.prepare('SELECT payload FROM ops_snapshots WHERE source=?').get('backlink-automation');
  let prior = {};
  try { prior = JSON.parse(previous?.payload || '{}'); } catch {}
  const result = { ...prior, candidates:candidates.map(c=>({...c, status:c.method==='manual'?'manual':'waiting_email'})) };
  const row = result.candidates[0];
  if (config.submittedChannels && typeof config.submittedChannels === 'object') {
    for (const candidate of result.candidates) {
      if (candidate.method === 'manual' && config.submittedChannels[candidate.name]) {
        const entry = config.submittedChannels[candidate.name];
        if (typeof entry === 'string') {
          candidate.status='submitted_review';
          candidate.submittedAt=entry;
        } else {
          candidate.status=['listed','awaiting_confirmation','submission_unconfirmed','email_required'].includes(entry.status) ? entry.status : 'submitted_review';
          candidate.submittedAt=entry.submittedAt;
          if (entry.listingUrl) candidate.listingUrl=entry.listingUrl;
        }
      }
    }
  }
  if (config.noLoginAttempted) result.candidates.find(c=>c.name==='NoLogin Tools').status='submission_unconfirmed';
  const tech = result.candidates.find(c=>c.name==='TechTools');
  if (tech.status === 'listed') {
    const listingUrl = 'https://techtools.cz/launchpad-api/listing/28646-bilingual-subtitle-merger';
    try {
      const response = await fetcher(listingUrl, {redirect:'error',signal:AbortSignal.timeout(25000)});
      const html = response.ok ? await response.text() : '';
      const verified = [...html.slice(0,1000000).matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["']/gi)]
        .some(m=>{try{return new URL(m[1],listingUrl).hostname==='subtitlemerger.online';}catch{return false;}});
      tech.linkVerified = verified;
      const checkedAt = new Date().toISOString();
      db.prepare('INSERT INTO ops_backlinks(url,status,checked_at,http_status,created_at) VALUES (?,?,?,?,?) ON CONFLICT(url) DO UPDATE SET status=excluded.status,checked_at=excluded.checked_at,http_status=excluded.http_status')
        .run(listingUrl,verified?'live':'unverified',checkedAt,response.status,checkedAt);
    } catch { tech.linkVerified = false; }
  }
  try {
    const lookup = await requestJson('https://curlship.com/api/listings?q=subtitlemerger.online', {}, fetcher);
    if (!lookup.ok || !Array.isArray(lookup.listings)) throw Error('invalid_lookup');
    let listing = matchingListing(lookup.listings);
    if (!listing && typeof config.curlshipEmail === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(config.curlshipEmail)) {
      const submitted = await requestJson('https://curlship.com/api/submit', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({url:site,email:config.curlshipEmail})
      }, fetcher);
      if (!submitted.ok || !submitted.listing?.id) throw Error('submission_unconfirmed');
      listing = submitted.listing;
    }
    if (listing) {
      row.status = 'api_listed';
      row.listingId = listing.id;
      row.tier = listing.tier;
      row.checkedAt = new Date().toISOString();
      if (Number.isSafeInteger(listing.id) && listing.id > 0) {
        row.listingUrl = 'https://curlship.com/l/' + listing.id;
        try {
          const response = await fetcher(row.listingUrl, {redirect:'error',signal:AbortSignal.timeout(25000)});
          const html = response.ok ? await response.text() : '';
          const links = [...html.slice(0,1000000).matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["']/gi)];
          const live = links.some(m=>{try{return new URL(m[1].replaceAll('&amp;','&'),row.listingUrl).hostname==='subtitlemerger.online';}catch{return false;}});
          row.linkVerified = live;
          db.prepare('INSERT INTO ops_backlinks(url,status,checked_at,http_status,created_at) VALUES (?,?,?,?,?) ON CONFLICT(url) DO UPDATE SET status=excluded.status,checked_at=excluded.checked_at,http_status=excluded.http_status')
            .run(row.listingUrl,live?'live':'unverified',row.checkedAt,response.status,row.checkedAt);
        } catch { row.linkVerified = false; }
      }
    }
  } catch (error) {
    row.status = 'check_failed';
    row.error = /^http_\d+$/.test(error.message) ? error.message : 'request_failed';
  }
  result.checkedAt = new Date().toISOString();
  db.prepare('INSERT INTO ops_snapshots(source,payload,updated_at) VALUES (?,?,?) ON CONFLICT(source) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at')
    .run('backlink-automation',JSON.stringify(result),result.checkedAt);
  return result;
}
export async function runWorker() {
  await mkdir(state,{recursive:true,mode:0o700});
  let config = {};
  try { config = JSON.parse(await readFile(join(state,'backlink-publisher.json'),'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  const db = new DatabaseSync(join(state,'dashboard.sqlite'));
  try {
    const result = await syncBacklinks(db,config);
    console.log(JSON.stringify({checkedAt:result.checkedAt, platforms:result.candidates.map(({name,status})=>({name,status}))}));
  } finally { db.close(); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runWorker();
