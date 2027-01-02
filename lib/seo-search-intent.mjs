// Keep the document and Next.js serialized metadata consistent during hydration.
const snippets = {
  '/merge-srt-files': {
    title: 'Merge SRT Files Online – Free Bilingual SRT Merger',
    description: 'Combine original and translated SRT tracks for the same video. Pair cues by timestamp, preview both languages and download a bilingual SRT locally.',
    previousDescription: 'Merge two SRT subtitle tracks by timestamp, review paired lines and download a bilingual SRT file in your browser.'
  },
  '/join-srt-files': {
    title: 'Join SRT Files in Sequence – Combine Two Video Parts',
    description: 'Append SRT subtitles from consecutive video clips. Enter the first clip’s duration to offset the second file, renumber cues and download the joined SRT.',
    previousDescription: 'Append the second subtitle file after the first video segment and renumber every cue in one SRT file.'
  },
  '/ai-subtitle-translator': {
    title: 'AI Subtitle Translator – Translate SRT and VTT Online',
    description: 'Translate an SRT or VTT file into a second language and download both lines with the original timestamps. Sign in for a limited free preview.',
    previousTitle: 'AI Subtitle Translator – Translate SRT and VTT Subtitles',
    previousDescription: 'Translate an SRT or VTT file into your chosen language and download a bilingual subtitle file with the original timing.'
  }
};

export function searchIntentSnippet(url) {
  const parsed = new URL(url);
  if (parsed.origin !== 'https://subtitlemerger.online') return null;
  return snippets[parsed.pathname.replace(/\/$/, '')] || null;
}

export function updateSearchIntentHtml(html, snippet) {
  let updated = html.replaceAll(snippet.previousDescription, snippet.description);
  if (snippet.previousTitle) updated = updated.replaceAll(snippet.previousTitle, snippet.title);
  return updated;
}

export async function withSearchIntent(request, response) {
  const snippet = searchIntentSnippet(request.url);
  if (!snippet || request.method !== 'GET' || response.status !== 200 ||
      !/^text\/html\b/i.test(response.headers.get('content-type') || '')) return response;
  const original = await response.text();
  const updated = updateSearchIntentHtml(original, snippet);
  const headers = new Headers(response.headers);
  for (const name of ['Content-Length', 'Content-Encoding', 'ETag']) headers.delete(name);
  return new Response(updated, { status: response.status, statusText: response.statusText, headers });
}
