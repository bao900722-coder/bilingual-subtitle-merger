import { FFmpeg } from './ffmpeg/index.js';
const base = new URL('./', import.meta.url);
self.onmessage = async ({ data }) => {
  const ff = new FFmpeg();
  let wasmURL;
  try {
    self.postMessage({ type: 'progress', message: 'Loading local media engine…' });
    const names = await (await fetch(new URL('parts.json', base))).json();
    const chunks = await Promise.all(names.map(async name => {
      const response = await fetch(new URL(name, base));
      if (!response.ok) throw Error('Media engine download failed');
      return response.arrayBuffer();
    }));
    const stream = new Blob(chunks).stream().pipeThrough(new DecompressionStream('gzip'));
    wasmURL = URL.createObjectURL(await new Response(stream).blob());
    await ff.load({ coreURL: new URL('ffmpeg-core.js', base).href, wasmURL });
    await ff.writeFile('input', new Uint8Array(data.buffer));
    let logs = [];
    ff.on('log', ({ message }) => { if (logs.length < 4000) logs.push(message); });
    if (data.action === 'inspect') {
      await ff.exec(['-i', 'input']);
      const tracks = [];
      for (const line of logs) {
        const match = line.match(/Stream #0:(\d+)(?:\[[^\]]+\])?(?:\(([^)]+)\))?.*?: Subtitle: ([^ ,]+)/);
        if (match) tracks.push({ index: tracks.length, stream: Number(match[1]), language: match[2] || 'und', codec: match[3] });
      }
      self.postMessage({ type: 'result', tracks });
    } else if (data.action === 'extract') {
      if (!Number.isInteger(data.index) || data.index < 0 || data.index > 255) throw Error('Invalid subtitle track');
      const code = await ff.exec(['-i', 'input', '-map', '0:s:' + data.index, '-c:s', 'srt', 'out.srt']);
      if (code !== 0) throw Error('This subtitle track cannot be converted to text. Bitmap tracks require OCR.');
      const bytes = await ff.readFile('out.srt');
      self.postMessage({ type: 'result', text: new TextDecoder().decode(bytes) });
    } else if (data.action === 'audio') {
      const code = await ff.exec(['-i', 'input', '-map', '0:a:0', '-vn', '-t', '601', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'out.pcm']);
      if (code !== 0) throw Error('No supported audio stream was found');
      const bytes = await ff.readFile('out.pcm');
      if (bytes.byteLength > 16000 * 601 * 4) throw Error('Use a recording of at most 10 minutes');
      const buffer = bytes.slice().buffer;
      self.postMessage({ type: 'result', buffer }, [buffer]);
    }
  } catch (error) {
    self.postMessage({ type: 'error', message: String(error?.message || error) });
  } finally {
    ff.terminate();
    if (wasmURL) URL.revokeObjectURL(wasmURL);
  }
};
