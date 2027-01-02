import test from 'node:test';
import assert from 'node:assert/strict';
import { searchIntentSnippet, withSearchIntent } from '../lib/seo-search-intent.mjs';

test('search snippets distinguish parallel tracks and sequential clips', () => {
  const merge = searchIntentSnippet('https://subtitlemerger.online/merge-srt-files/?utm_source=test');
  const join = searchIntentSnippet('https://subtitlemerger.online/join-srt-files/');
  assert.match(merge.description, /original and translated/);
  assert.match(join.description, /consecutive video clips/);
  assert.match(searchIntentSnippet('https://subtitlemerger.online/ai-subtitle-translator').title, /SRT & VTT/);
});
test('unrelated origins, routes and non-HTML responses are untouched', () => {
  assert.equal(searchIntentSnippet('https://example.com/merge-srt-files/'), null);
  assert.equal(searchIntentSnippet('https://subtitlemerger.online/'), null);
  const response = new Response('missing', { status: 404 });
  assert.equal(withSearchIntent(new Request('https://subtitlemerger.online/merge-srt-files/'), response), response);
});
