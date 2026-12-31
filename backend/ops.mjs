const DAY = 86400000;
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
});
const validUrl = value => {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port ||
        !u.hostname.includes('.') || /^[\d.]+$/.test(u.hostname) || u.hostname.includes(':') ||
        /(^|\.)(localhost|local|internal|test|invalid)$/.test(u.hostname) ||
        /(^|\.)subtitlemerger\.online$/.test(u.hostname)) return null;
    u.hash = '';
    return u;
  } catch { return null; }
};
export async function opsApi(request, env, user) {
  const admin = String(env.OPS_ADMIN_EMAIL || '').trim().toLowerCase();
  if (!admin) return json({ error: 'admin_not_configured' }, 503);
  if (!user) return json({ error: 'sign_in_required' }, 401);
  if (String(user.email).toLowerCase() !== admin) return json({ error: 'forbidden' }, 403);
  if (!env.DB) return json({ error: 'database_unavailable' }, 503);
  if (request.method === 'POST') {
    if (request.headers.get('Origin') !== new URL(request.url).origin ||
        !request.headers.get('Content-Type')?.startsWith('application/json')) return json({ error: 'invalid_origin' }, 403);
    const body = await request.json().catch(() => null);
    const url = validUrl(body?.url);
    if (!url || url.href.length > 2000) return json({ error: 'invalid_url' }, 400);
    await env.DB.prepare('INSERT INTO ops_backlinks (url, status, created_at) VALUES (?1, ?2, ?3) ON CONFLICT(url) DO NOTHING')
      .bind(url.href, 'pending', new Date().toISOString()).run();
    return json({ ok: true });
  }
  const days = Number(new URL(request.url).searchParams.get('days') || 7);
  if (![7, 28, 90].includes(days)) return json({ error: 'invalid_range' }, 400);
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const start = new Date(today.getTime() - (days - 1) * DAY).toISOString();
  const prev = new Date(today.getTime() - (2 * days - 1) * DAY).toISOString();
  const end = new Date(today.getTime() + DAY).toISOString();
  const filter = "occurred_at >= ?1 AND occurred_at < ?2 AND COALESCE(json_extract(CASE WHEN json_valid(props) THEN props ELSE '{}' END, '$.probe'), 0) NOT IN (1, '1', 'true')";
  const safeProps = "CASE WHEN json_valid(props) THEN props ELSE '{}' END";
  const q = (sql, ...args) => {
    const statement = env.DB.prepare(sql);
    return (args.length ? statement.bind(...args) : statement).all().then(r => r.results || []);
  };
  const [daily, events, previous, pages, sources, links, snap, orders, entrances] = await Promise.all([
    q(`SELECT substr(occurred_at,1,10) AS day, name, COUNT(*) AS n FROM shipsite_events WHERE ${filter} AND occurred_at >= ?3 GROUP BY day,name ORDER BY day`, prev, end, start),
    q(`SELECT name, COUNT(*) AS n FROM shipsite_events WHERE ${filter} AND occurred_at >= ?3 GROUP BY name`, prev, end, start),
    q(`SELECT name, COUNT(*) AS n FROM shipsite_events WHERE ${filter} AND occurred_at < ?3 GROUP BY name`, prev, end, start),
    q(`SELECT path, COUNT(*) AS n FROM shipsite_events WHERE ${filter} AND occurred_at >= ?3 AND name='page_view' GROUP BY path ORDER BY n DESC LIMIT 20`, prev, end, start),
    q(`SELECT COALESCE(NULLIF(json_extract(${safeProps}, '$.referrer'), ''), '(unknown/direct)') AS source, COUNT(*) AS n FROM shipsite_events WHERE ${filter} AND occurred_at >= ?3 AND name='page_view' GROUP BY source ORDER BY n DESC LIMIT 20`, prev, end, start),
    q('SELECT url,status,checked_at,http_status FROM ops_backlinks ORDER BY created_at DESC LIMIT 200'),
    q('SELECT source,payload,updated_at FROM ops_snapshots'),
    q("SELECT COUNT(*) AS n, COALESCE(SUM(amount_usd),0) AS revenue FROM pay_orders WHERE status IN ('paid','completed','succeeded') AND COALESCE(updated_at,created_at) >= ?1 AND COALESCE(updated_at,created_at) < ?2", start, end),
    q(`SELECT substr(occurred_at,1,10) AS day, COUNT(*) AS n FROM shipsite_events WHERE ${filter} AND name='page_view' AND json_extract(${safeProps}, '$.entrance')=1 GROUP BY day ORDER BY day`, prev, end)
  ]);
  const snapshots = Object.fromEntries(snap.map(s => {
    try { return [s.source, { ...JSON.parse(s.payload), updatedAt: s.updated_at }]; } catch { return [s.source, null]; }
  }));
  return json({ days, start, end, daily, events, previous, pages, sources, links, snapshots, orders: orders[0], entrances, prevStart: prev });
}

function base64url(bytes) {
  let s = ''; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}
async function googleToken(credentials) {
  const now = Math.floor(Date.now() / 1000);
  const encode = obj => base64url(new TextEncoder().encode(JSON.stringify(obj)));
  const input = encode({ alg: 'RS256', typ: 'JWT' }) + '.' + encode({
    iss: credentials.client_email, scope: 'https://www.googleapis.com/auth/webmasters.readonly',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600
  });
  const raw = credentials.private_key.replace(/-----[^-]+-----|\s/g, '');
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(raw), c => c.charCodeAt(0)),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(input));
  const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: input + '.' + base64url(new Uint8Array(sig)) }),
    signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('google_token_failed');
  return (await response.json()).access_token;
}
async function snapshot(env, source, payload) {
  await env.DB.prepare('INSERT INTO ops_snapshots (source,payload,updated_at) VALUES (?1,?2,?3) ON CONFLICT(source) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at')
    .bind(source, JSON.stringify(payload), new Date().toISOString()).run();
}
export async function collectOps(env) {
  if (!env.DB) return;
  if (env.GSC_SERVICE_ACCOUNT_JSON) {
    try {
      const token = await googleToken(JSON.parse(env.GSC_SERVICE_ACCOUNT_JSON));
      const property = env.GSC_SITE_URL || 'sc-domain:subtitlemerger.online';
      const endpoint = 'https://www.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(property) + '/searchAnalytics/query';
      const date = ms => new Date(ms).toISOString().slice(0, 10);
      const startDate = date(Date.now() - 180 * DAY), endDate = date(Date.now() - 2 * DAY);
      const query = async dimensions => {
        const r = await fetch(endpoint, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ startDate, endDate, dimensions, rowLimit: 25000 }), signal: AbortSignal.timeout(20000) });
        if (!r.ok) throw new Error('gsc_query_failed');
        return (await r.json()).rows || [];
      };
      const [daily, queries] = await Promise.all([query(['date']), query(['query'])]);
      await snapshot(env, 'gsc', { daily, queries, startDate, endDate, status: 'ok' });
      await env.DB.prepare("DELETE FROM ops_snapshots WHERE source='gsc_error'").run();
    } catch {
      await snapshot(env, 'gsc_error', { status: 'failed' });
      console.error('ops_gsc_collection_failed');
    }
  }
  const rows = await env.DB.prepare('SELECT url FROM ops_backlinks ORDER BY COALESCE(checked_at,\'\') ASC LIMIT 30').all();
  for (const row of rows.results || []) {
    let status = 'unverified', code = 0;
    try {
      let u = validUrl(row.url), response;
      for (let i = 0; u && i < 4; i++) {
        response = await fetch(u.href, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
        code = response.status;
        if ([301,302,303,307,308].includes(code)) { u = validUrl(new URL(response.headers.get('Location'), u).href); continue; }
        break;
      }
      if (response?.ok && u) {
        const html = (await response.text()).slice(0, 1000000);
        const hrefs = [...html.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["']/gi)].map(m => m[1].replaceAll('&amp;', '&'));
        status = hrefs.some(h => { try { return /^(www\.)?subtitlemerger\.online$/.test(new URL(h, u).hostname); } catch { return false; } }) ? 'live' : 'not_found';
      }
    } catch { /* Keep unverified. */ }
    await env.DB.prepare('UPDATE ops_backlinks SET status=?1,checked_at=?2,http_status=?3 WHERE url=?4')
      .bind(status, new Date().toISOString(), code, row.url).run();
  }
}
