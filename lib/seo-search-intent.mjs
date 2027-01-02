// Search snippets distinguish parallel language tracks from sequential video parts.
const snippets = {
  '/merge-srt-files': {
    title: 'Merge SRT Files Online – Free Bilingual SRT Merger',
    description: 'Combine original and translated SRT tracks for the same video. Pair cues by timestamp, preview both languages and download a bilingual SRT locally.'
  },
  '/join-srt-files': {
    title: 'Join SRT Files in Sequence – Combine Two Video Parts',
    description: 'Append SRT subtitles from consecutive video clips. Enter the first clip’s duration to offset the second file, renumber cues and download the joined SRT.'
  },
  '/ai-subtitle-translator': {
    title: 'AI Subtitle Translator – Translate SRT & VTT Online',
    description: 'Translate an SRT or VTT file into a second language and download both lines with the original timestamps. Sign in for a limited free preview.'
  }
};

export function searchIntentSnippet(url) {
  const parsed = new URL(url);
  if (parsed.origin !== 'https://subtitlemerger.online') return null;
  return snippets[parsed.pathname.replace(/\/$/, '')] || null;
}

export function withSearchIntent(request, response) {
  const snippet = searchIntentSnippet(request.url);
  if (!snippet || request.method !== 'GET' || response.status !== 200 ||
      !/^text\/html\b/i.test(response.headers.get('content-type') || '')) return response;
  const headers = new Headers(response.headers);
  headers.delete('Content-Length');
  headers.delete('ETag');
  const attribute = (name, value) => ({ element(el) { el.setAttribute(name, value); } });
  return new HTMLRewriter()
    .on('head title', { element(el) { el.setInnerContent(snippet.title); } })
    .on('head meta[name="description"]', attribute('content', snippet.description))
    .on('head meta[property="og:title"]', attribute('content', snippet.title))
    .on('head meta[property="og:description"]', attribute('content', snippet.description))
    .on('head meta[name="twitter:title"]', attribute('content', snippet.title))
    .on('head meta[name="twitter:description"]', attribute('content', snippet.description))
    .transform(new Response(response.body, { status: response.status, statusText: response.statusText, headers }));
}
