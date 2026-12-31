(async () => {
  const status = document.getElementById('status');
  document.querySelectorAll('button[data-file]').forEach(button => button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      status.textContent = 'Preparing archive…';
      const manifest = await (await fetch('manifest.json')).json();
      const entry = manifest.components.find(item => item.file === button.dataset.file);
      if (!entry || !entry.parts.length) throw Error('Archive unavailable');
      const parts = await Promise.all(entry.parts.map(async part => {
        const response = await fetch('files/' + encodeURIComponent(part));
        if (!response.ok) throw Error('Part unavailable');
        return response.arrayBuffer();
      }));
      const blob = new Blob(parts);
      const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
      const hex = Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join('');
      if (blob.size !== entry.bytes || hex !== entry.sha256) throw Error('Checksum mismatch');
      const url = URL.createObjectURL(blob), a = document.createElement('a');
      a.href = url; a.download = entry.file; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      status.textContent = 'Archive downloaded and verified.';
    } catch (error) { status.textContent = 'Download failed. Use the individual parts or try again.'; }
    finally { button.disabled = false; }
  }));
})();
