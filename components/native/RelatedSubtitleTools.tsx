const tools = [
  { path: "/", label: "Bilingual Subtitle Merger" },
  { path: "/merge-srt-files/", label: "Merge SRT Files" },
  { path: "/merge-vtt-files/", label: "Merge VTT Files" },
  { path: "/ai-subtitle-translator/", label: "AI Subtitle Translator" },
  { path: "/subtitle-cleaner/", label: "Subtitle Cleaner" },
  { path: "/subtitle-duplicate-remover/", label: "Subtitle Duplicate Remover" },
  { path: "/subtitle-splitter/", label: "Subtitle Splitter" },
];

export function RelatedSubtitleTools({ currentPath }: { currentPath: string }) {
  return (
    <section className="ss-guide-section">
      <h2>{currentPath === "/" ? "Subtitle tools" : "Related subtitle tools"}</h2>
      <div className="ss-related-tools">
        {tools.filter(tool => tool.path !== currentPath).map(tool => (
          <a key={tool.path} href={tool.path}>{tool.label} <span aria-hidden="true">↗</span></a>
        ))}
      </div>
    </section>
  );
}
