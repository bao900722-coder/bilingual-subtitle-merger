import test from 'node:test';
import assert from 'node:assert/strict';
import { searchIntentSnippet, withSearchIntent } from '../lib/seo-search-intent.mjs';

test('search snippets distinguish parallel tracks and sequential clips', () => {
  const merge = searchIntentSnippet('https://subtitlemerger.online/merge-srt-files/?utm_source=test');
  const join = searchIntentSnippet('https://subtitlemerger.online/join-srt-files/');
  assert.match(merge.description, /original and translated/);
  assert.match(join.description, /consecutive video clips/);
  assert.match(searchIntentSnippet('https://subtitlemerger.online/ai-subtitle-translator').title, /SRT and VTT/);
});
test('unrelated origins, routes and non-HTML responses are untouched', async () => {
  assert.equal(searchIntentSnippet('https://example.com/merge-srt-files/'), null);
  assert.equal(searchIntentSnippet('https://subtitlemerger.online/'), null);
  const response = new Response('missing', { status: 404 });
  assert.equal(await withSearchIntent(new Request('https://subtitlemerger.online/merge-srt-files/'), response), response);
});

test('updates both HTML and serialized metadata together', async () => {
  const snippet = searchIntentSnippet('https://subtitlemerger.online/ai-subtitle-translator/');
  const original = '<title>' + snippet.previousTitle + '</title><meta content="' + snippet.previousDescription + '"><script>' + snippet.previousTitle + ' ' + snippet.previousDescription + '</script>';
  const response = await withSearchIntent(new Request('https://subtitlemerger.online/ai-subtitle-translator/'), new Response(original, { headers: { 'Content-Type': 'text/html', ETag: 'old' } }));
  const html = await response.text();
  assert.equal(html.includes(snippet.previousTitle), false);
  assert.equal(html.includes(snippet.previousDescription), false);
  assert.equal(html.split(snippet.description).length - 1, 2);
  assert.equal(response.headers.get('ETag'), null);
});
