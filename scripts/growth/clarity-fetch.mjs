import { lookup } from 'node:dns/promises';
import { isIPv4 } from 'node:net';
import https from 'node:https';

const host = 'www.clarity.ms';
function publicIPv4(ip) {
  if (!isIPv4(ip)) return false;
  const [a,b] = ip.split('.').map(Number);
  return a !== 0 && a !== 10 && a !== 127 && a < 224 &&
    !(a === 169 && b === 254) && !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && b === 168) && !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 198 && (b === 18 || b === 19));
}

// Some system resolvers return 0.0.0.0 for Clarity. Limit the fallback to
// this API host, and keep normal HTTPS hostname and certificate verification.
export async function clarityFetch(token) {
  let address;
  try { address = (await lookup(host, {family:4})).address; } catch {}
  const url = 'https://www.clarity.ms/export-data/api/v1/project-live-insights?numOfDays=1';
  const headers = {Authorization:'Bearer '+token, 'Content-Type':'application/json'};
  if (publicIPv4(address || '')) return fetch(url, {headers, signal:AbortSignal.timeout(30000), redirect:'error'});
  const dns = await fetch('https://dns.google/resolve?name=www.clarity.ms&type=A', {
    signal:AbortSignal.timeout(10000), redirect:'error'
  });
  if (!dns.ok) throw Error('clarity_dns_failed');
  const answer = await dns.json();
  address = answer.Answer?.find(x => x.type === 1 && publicIPv4(x.data))?.data;
  if (answer.Status !== 0 || !address) throw Error('clarity_dns_invalid');
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers, signal:AbortSignal.timeout(30000),
      lookup:(_host, options, cb) => options.all
        ? cb(null, [{address, family:4}]) : cb(null, address, 4)
    }, res => {
      const chunks = [];
      let size = 0;
      res.on('data', chunk => {
        size += chunk.length;
        if (size > 10 * 1024 * 1024) { res.destroy(Error('clarity_response_too_large')); return; }
        chunks.push(chunk);
      });
      res.on('error', reject);
      res.on('end', () => resolve(new Response(Buffer.concat(chunks), {status:res.statusCode})));
    });
    req.on('error', reject);
  });
}
