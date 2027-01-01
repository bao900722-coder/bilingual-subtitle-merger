import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const read = path => readFileSync(path, 'utf8');
const archive = 'restore/archive/';
const manifest = JSON.parse(read('restore/MANIFEST.json'));

test('archive integrity and all 31 sitemap routes', () => {
  const paths = new Set();
  let total = 0;
  for (const { path, bytes, sha256 } of manifest.files) {
    const data = readFileSync(path);
    assert.equal(data.length, bytes, path);
    assert.equal(createHash('sha256').update(data).digest('hex'), sha256, path);
    paths.add(path);
    total += bytes;
  }
  assert.equal(total, manifest.totals.bytesOnDisk);
  const locations = [...read(archive + 'sitemap.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1]);
  assert.equal(new Set(locations).size, 31);
  assert.deepEqual(locations.sort(), manifest.sitemapRoutes.map(r => r.loc).sort());
  for (const loc of locations) {
    assert.ok(paths.has('restore/archive' + new URL(loc).pathname + 'index.html'), loc);
  }
});

const home = JSON.parse(read('content/home.json'));
test('homepage source and overlay preserve archive metadata', () => {
  const route = JSON.parse(read('lib/site-config.json')).routes.find(r => r.path === '/');
  assert.equal(route.title, home.title);
  assert.equal(route.description, home.description);
  assert.match(home.description, /free in your browser.*Preview.*download.*No uploads/);
  assert.doesNotMatch(read('deploy/production-20261231/overlay.mjs'), /rewriteHome|HTMLRewriter/);
});

for (const [dir, title, heading, links] of [
  ['', 'Subtitle Merger – Merge SRT & VTT Files Online Free', 'Free Bilingual Subtitle Merger',
    [['/merge-srt-files/', 'merge SRT files'], ['/merge-vtt-files/', 'merge WebVTT files'], ['/ass-to-srt/', 'convert ASS to SRT']]],
  ['ass-to-srt/', 'ASS to SRT Converter Online – Free, No Upload', 'ASS to SRT Converter',
    [['/', 'merge the converted SRT with a second subtitle track']]],
]) {
  test('/' + dir + ' metadata and contextual links survive hydration and navigation', () => {
    const base = archive + dir;
    const html = read(base + 'index.html');
    const inline = [...html.matchAll(/self\.__next_f\.push\(\[1,(".*?")\]\)<\/script>/g)]
      .map(m => JSON.parse(m[1])).join('');
    assert.equal(inline, read(base + 'index.txt'));
    assert.equal(inline, read(base + '__next._full.txt'));
    assert.equal(html.match(/<title>(.*?)<\/title>/)[1].replaceAll('&amp;', '&'), title);
    const description = html.match(/<meta name="description" content="([^"]+)"/)[1];
    if (dir) assert.match(description, /ASS or SSA.*locally.*Filter.*effects.*preview.*download/);
    else {
      assert.equal(description, home.description);
      assert.equal(title, home.title);
      assert.equal(heading, home.h1);
    }
    assert.ok(html.includes('<h1 id="' + (dir ? 'tool' : 'merge') + '-title"><span class="ss-hero-title">' + heading + '</span>'));
    const segment = read(base + (dir ? '__next.$c$path.__PAGE__.txt' : '__next.__PAGE__.txt'));
    for (const stream of [inline, segment]) {
      assert.ok(stream.includes('["$","title","0",{"children":"' + title + '"}]'));
      assert.ok(stream.includes('"name":"description","content":"' + description + '"'));
      assert.ok(stream.includes('"className":"ss-hero-title","children":"' + heading + '"'));
      for (const [href, label] of links) {
        assert.equal(html.split('<a href="' + href + '">' + label + '</a>').length, 2);
        assert.ok(stream.includes(JSON.stringify(['$', 'a', null, { href, children: label }])));
      }
    }
  });
}

test('homepage presents ASS conversion as a separate option', () => {
  const prefix = 'For a separate ASS or SSA conversion, ';
  const sentence = prefix + '<a href="/ass-to-srt/">convert ASS to SRT</a>.';
  for (const path of ['components/native/HomePage.tsx', archive + 'index.html']) {
    assert.ok(read(path).includes(sentence), path);
  }
  const link = JSON.stringify(['$', 'a', null, { href: '/ass-to-srt/', children: 'convert ASS to SRT' }]);
  for (const file of ['index.txt', '__next._full.txt', '__next.__PAGE__.txt']) {
    assert.ok(read(archive + file).includes(prefix + '",' + link + ',".'), file);
  }
});
