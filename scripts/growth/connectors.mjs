import { clarityFetch } from './clarity-fetch.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes, createHash } from 'node:crypto';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const run = promisify(execFile);
const account = 'subtitlemerger';
const prefix = 'online.subtitlemerger.growth.';
const origin = 'http://127.0.0.1:4317';
const scope = 'https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly';
const pending = new Map();
const service = name => prefix + name;
const secretDir = join(homedir(), '.config', 'siteops-secrets');
const secretFile = join(secretDir, 'connectors.json');
async function readKeys() {
  try { return JSON.parse(await readFile(secretFile, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
}
async function keyGet(name) { return (await readKeys())[name] || null; }
async function keyPut(name, value) {
  await mkdir(secretDir, {recursive:true,mode:0o700});
  const keys = await readKeys();
  keys[name] = value;
  const tmp = secretFile + '.' + process.pid + '.tmp';
  await writeFile(tmp, JSON.stringify(keys), {mode:0o600});
  await rename(tmp, secretFile);
}
const reply = (res, code, data) => {
  res.writeHead(code, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store' });
  res.end(JSON.stringify(data));
};
const read = async (db, source) => {
  const r = await db.prepare('SELECT payload,updated_at FROM ops_snapshots WHERE source=?1').bind(source).all();
  const row = r.results[0];
  try { return row ? { ...JSON.parse(row.payload), updatedAt:row.updated_at } : null; } catch { return null; }
};
const save = async (db, source, data) => db.prepare(
  'INSERT INTO ops_snapshots (source,payload,updated_at) VALUES (?1,?2,?3) ON CONFLICT(source) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at'
).bind(source,JSON.stringify(data),new Date().toISOString()).run();
async function googleAccess() {
  const client = await keyGet('google-client'), tokens = await keyGet('google-tokens');
  if (!client || !tokens?.refresh_token) throw new Error('google_not_authorized');
  const r = await fetch('https://oauth2.googleapis.com/token', { method:'POST', body:new URLSearchParams({
    client_id:client.client_id, client_secret:client.client_secret, refresh_token:tokens.refresh_token, grant_type:'refresh_token'
  }), signal:AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('google_token_' + r.status);
  return (await r.json()).access_token;
}
async function api(url, token, body) {
  const r = await fetch(url, { method:body ? 'POST' : 'GET', headers:{ Authorization:'Bearer '+token, ...(body?{'Content-Type':'application/json'}:{}) },
    ...(body ? {body:JSON.stringify(body)} : {}), signal:AbortSignal.timeout(30000) });
  if (!r.ok) {
    const detail = await r.json().catch(()=>null);
    const reason = detail?.error?.details?.find(x=>typeof x.reason==='string')?.reason;
    throw new Error('api_' + r.status + (reason && /^[A-Z_]+$/.test(reason) ? '_' + reason : ''));
  }
  return r.json();
}
async function discover(db) {
  const token = await googleAccess();
  const config = await read(db,'connection-config') || {};
  try {
    const sites = (await api('https://www.googleapis.com/webmasters/v3/sites',token)).siteEntry || [];
    const matching = sites.filter(s => ['sc-domain:subtitlemerger.online','https://subtitlemerger.online/'].includes(s.siteUrl));
    if (!config.gscSite && matching.length) config.gscSite = matching[0].siteUrl;
    config.gscSites = matching.map(s=>s.siteUrl);
    await save(db,'gsc_error',{status:matching.length?'ok':'property_not_found'});
  } catch (e) { await save(db,'gsc_error',{status:e.message}); }
  try {
    let page = '', matches = [];
    for (let n=0;n<10;n++) {
      const data = await api('https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200' + (page?'&pageToken='+encodeURIComponent(page):''),token);
      for (const a of data.accountSummaries || []) for (const p of a.propertySummaries || []) {
        const id = String(p.property || '').replace('properties/','');
        if (!/^\d+$/.test(id)) continue;
        try {
          const streams = await api('https://analyticsadmin.googleapis.com/v1beta/properties/'+id+'/dataStreams',token);
          if ((streams.dataStreams || []).some(s=>s.webStreamData?.measurementId === 'G-ZPHRY2QYKN')) matches.push({ id, name:p.displayName });
        } catch { /* Admin API or individual property unavailable. */ }
      }
      page = data.nextPageToken || ''; if (!page) break;
    }
    config.gaMatches = matches;
    if (!config.gaProperty && matches.length === 1) config.gaProperty = matches[0].id;
    config.gaDiscoveryUnavailable = false;
    if (!matches.length) await save(db,'ga4_error',{status:'property_not_found'});
  } catch (e) { config.gaDiscoveryUnavailable = true; await save(db,'ga4_error',{status:e.message}); }
  await save(db,'connection-config',config);
  return config;
}
const date = ms => new Date(ms).toISOString().slice(0,10);
async function syncGoogle(db) {
  const token = await googleAccess(), config = await read(db,'connection-config') || {};
  const startDate = date(Date.now()-179*86400000), endDate = date(Date.now()-2*86400000);
  const errors = [];
  if (config.gscSite) {
    try {
      const url = 'https://www.googleapis.com/webmasters/v3/sites/'+encodeURIComponent(config.gscSite)+'/searchAnalytics/query';
      const [daily,queries] = await Promise.all(['date','query'].map(dim=>api(url,token,{startDate,endDate,dimensions:[dim],rowLimit:25000})));
      await save(db,'gsc',{daily:daily.rows||[],queries:queries.rows||[],startDate,endDate,status:'ok'});
      await save(db,'gsc_error',{status:'ok'});
    } catch(e) { errors.push('gsc'); await save(db,'gsc_error',{status:e.message}); }
  }
  if (config.gaProperty) {
    try {
      const endpoint = 'https://analyticsdata.googleapis.com/v1beta/properties/'+config.gaProperty+':runReport';
      const report = (dimension,metrics) => api(endpoint,token,{
        dateRanges:[{startDate, endDate:date(Date.now()-86400000)}], dimensions:[{name:dimension}],
        metrics:metrics.map(name=>({name})), limit:10000,
        dimensionFilter:{filter:{fieldName:'hostName',stringFilter:{matchType:'EXACT',value:'subtitlemerger.online'}}}
      });
      const [daily, sources, pages] = await Promise.all([
        report('date',['sessions','screenPageViews','totalUsers','engagedSessions']),
        report('sessionSourceMedium',['sessions']), report('pagePath',['screenPageViews'])
      ]);
      const parse = r => (r.rows||[]).map(row=>({dimension:row.dimensionValues?.[0]?.value, values:(row.metricValues||[]).map(v=>Number(v.value))}));
      await save(db,'ga4',{daily:parse(daily),sources:parse(sources),pages:parse(pages),startDate,endDate:date(Date.now()-86400000),status:'ok'});
      await save(db,'ga4_error',{status:'ok'});
    } catch(e) { errors.push('ga4'); await save(db,'ga4_error',{status:e.message}); }
  }
  return errors;
}
export async function syncClarity(db, force = false) {
  const token = await keyGet('clarity-token');
  if (!token?.token) return;
  const previous = await read(db,'clarity-attempt');
  if (previous && !force && Date.now()-Date.parse(previous.updatedAt)<86400000) return;
  const today = date(Date.now());
  const attempts = previous?.day === today ? Number(previous.count || 0) : 0;
  if (attempts >= 8) return;
  // Record attempts as well as successes to respect the per-project daily quota.
  await save(db,'clarity-attempt',{day:today,count:attempts+1});
  try {
    const r = await clarityFetch(token.token);
    if (!r.ok) throw new Error('clarity_'+r.status);
    const metrics = await r.json();
    await save(db,'clarity',{metrics,window:'rolling-24h',status:'ok'});
    await save(db,'clarity_error',{status:'ok'});
  } catch(e) { await save(db,'clarity_error',{status:e.message}); }
}
export async function syncConnectors(db, {forceClarity = false} = {}) {
  if (await keyGet('google-tokens')) {
    try { await syncGoogle(db); } catch { await save(db,'google_error',{status:'refresh_failed'}); }
  }
  await syncClarity(db, forceClarity);
}
export async function connectionStatus(db) {
  const [client,tokens,clarity,config,gsc,ga4,cl,ge,ae,ce] = await Promise.all([
    keyGet('google-client'),keyGet('google-tokens'),keyGet('clarity-token'),
    read(db,'connection-config'),read(db,'gsc'),read(db,'ga4'),read(db,'clarity'),
    read(db,'gsc_error'),read(db,'ga4_error'),read(db,'clarity_error')
  ]);
  const searchWrite = await keyGet('google-search-write-tokens');
  return { searchWriteAuthorized:!!searchWrite?.refresh_token, clientReady:!!client, googleAuthorized:!!tokens?.refresh_token, clarityConfigured:!!clarity?.token,
    config:config||{}, updated:{gsc:gsc?.updatedAt,ga4:ga4?.updatedAt,clarity:cl?.updatedAt},
    errors:{gsc:ge?.status,ga4:ae?.status,clarity:ce?.status} };
}
export async function handleConnections(req,res,url,db) {
  if (url.pathname === '/auth/google/start' && req.method === 'GET') {
    const client = await keyGet('google-client');
    if (!client) { res.writeHead(303,{Location:'/ops/connections/'}).end(); return true; }
    const state = randomBytes(24).toString('base64url'), verifier=randomBytes(48).toString('base64url');
    const purpose = url.searchParams.get('purpose') === 'search-write' ? 'search-write' : 'read';
    pending.set(state,{verifier,at:Date.now(),purpose});
    for (const [k,v] of pending) if(Date.now()-v.at>600000) pending.delete(k);
    const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    auth.search = new URLSearchParams({client_id:client.client_id,redirect_uri:origin+'/auth/google/callback',
      response_type:'code',scope:purpose==='search-write'?'https://www.googleapis.com/auth/webmasters':scope,access_type:'offline',prompt:'consent',state,
      code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'}).toString();
    res.writeHead(302,{Location:auth.href,'Cache-Control':'no-store',
      'Set-Cookie':'subtitle_oauth_state='+state+'; HttpOnly; SameSite=Lax; Path=/auth/google; Max-Age=600'}).end(); return true;
  }
  if (url.pathname === '/auth/google/callback' && req.method === 'GET') {
    const state=url.searchParams.get('state'), p=pending.get(state); pending.delete(state);
    let stage = 'state';
    try {
      const cookie = /(?:^|;\s*)subtitle_oauth_state=([^;]+)/.exec(req.headers.cookie || '')?.[1];
      if (!p || cookie !== state || Date.now()-p.at>600000 || !url.searchParams.get('code')) throw Error();
      stage = 'token_exchange';
      const client=await keyGet('google-client');
      const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({
        client_id:client.client_id,client_secret:client.client_secret,code:url.searchParams.get('code'),
        code_verifier:p.verifier,redirect_uri:origin+'/auth/google/callback',grant_type:'authorization_code'
      }),signal:AbortSignal.timeout(20000)});
      const t=await r.json();
      if (!r.ok) { stage = ['invalid_client','invalid_grant','invalid_request'].includes(t.error) ? t.error : 'token_http_'+r.status; throw Error(); }
      if (!t.refresh_token) { stage = 'missing_refresh_token'; throw Error(); }
      stage = 'keychain_write';
      if (p.purpose === 'search-write') {
        if (!(t.scope || '').split(' ').includes('https://www.googleapis.com/auth/webmasters')) {
          stage = 'missing_write_scope'; throw Error();
        }
        await keyPut('google-search-write-tokens',{refresh_token:t.refresh_token});
      } else {
        await keyPut('google-tokens',{refresh_token:t.refresh_token});
        try { await discover(db); await syncGoogle(db); } catch { await save(db,'google_error',{status:'discovery_failed'}); }
      }
      res.writeHead(303,{Location:'/ops/connections/?result='+(p.purpose==='search-write'?'search_write_connected':'google_connected'),'Set-Cookie':'subtitle_oauth_state=; HttpOnly; SameSite=Lax; Path=/auth/google; Max-Age=0'}).end();
    } catch {
      console.error('Google OAuth failed at '+stage);
      res.writeHead(303,{Location:'/ops/connections/?result=google_failed','Set-Cookie':'subtitle_oauth_state=; HttpOnly; SameSite=Lax; Path=/auth/google; Max-Age=0'}).end();
    }
    return true;
  }
  if (!url.pathname.startsWith('/api/connections')) return false;
  if (req.method === 'GET' && url.pathname === '/api/connections') { reply(res,200,await connectionStatus(db)); return true; }
  if (req.method !== 'POST' || req.headers.origin !== origin || !req.headers['content-type']?.startsWith('application/json')) {
    reply(res,403,{error:'invalid_origin'}); return true;
  }
  let raw='';
  for await(const chunk of req) { raw+=chunk; if(raw.length>32768) { reply(res,413,{error:'too_large'}); return true; } }
  try {
    const data=JSON.parse(raw);
    if(url.pathname === '/api/connections/google-client') {
      const c=data.installed;
      if(!c?.client_id?.endsWith('.apps.googleusercontent.com') || !c.client_secret) { reply(res,400,{error:'desktop_client_required'}); return true; }
      await keyPut('google-client',{client_id:c.client_id,client_secret:c.client_secret});
    } else if(url.pathname === '/api/connections/clarity') {
      if(typeof data.token !== 'string' || data.token.length<20 || data.token.length>8000) { reply(res,400,{error:'invalid_token'}); return true; }
      await keyPut('clarity-token',{token:data.token.trim()});
      await syncClarity(db, true);
    } else if(url.pathname === '/api/connections/config') {
      const config=await read(db,'connection-config')||{};
      if(data.gaProperty && !/^\d{5,20}$/.test(data.gaProperty)) { reply(res,400,{error:'invalid_property'}); return true; }
      if(data.gscSite && !(config.gscSites||[]).includes(data.gscSite)) { reply(res,400,{error:'invalid_site'}); return true; }
      if(data.gaProperty) config.gaProperty=data.gaProperty;
      if(data.gscSite) config.gscSite=data.gscSite;
      await save(db,'connection-config',config);
    } else if(url.pathname === '/api/connections/sync') {
      await discover(db).catch(e=>save(db,'google_error',{status:e.message})); await syncConnectors(db,{forceClarity:true});
    } else { reply(res,404,{error:'not_found'}); return true; }
    reply(res,200,{ok:true});
  } catch { reply(res,400,{error:'connection_failed'}); }
  return true;
}
