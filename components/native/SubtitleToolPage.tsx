import { HeroTool } from "../Layout";
import { RelatedSubtitleTools } from "./RelatedSubtitleTools";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { MergeTool } from "./MergeTool";
import { HomeTranslateTool } from "./HomeTranslateTool";
import { uiStringsFor } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";

type ToolPage = {
  format: "srt" | "vtt" | null;
  title: string;
  subtitle: string;
  steps: [string, string][];
  example?: {
    id: string;
    heading: string;
    lead: string;
    before: { label: string; text: string };
    /** A merge shows both input tracks: `before` and `second` sit side by side, the result under them. */
    second?: { label: string; text: string };
    after: { label: string; text: string };
  };
  questions: [string, React.ReactNode][];
};

// The translator page's before/after listing: the tool spec's own two-cue
// sample — the same file the tool's "Use sample subtitles" button loads —
// shown as the upload and as the bilingual download. The "after" text follows
// the rule the translation lane applies in backend/translate.mjs
// (buildBilingual): cue numbers and timing lines stay verbatim and each
// translation is appended directly under its original line, so the two
// listings cannot drift.
const EXAMPLE_CUES = [
  { timing: "00:00:01,000 --> 00:00:03,000", en: "Welcome to the studio.", es: "Bienvenidos al estudio." },
  { timing: "00:00:04,000 --> 00:00:06,000", en: "We start recording now.", es: "Empezamos a grabar ahora." },
];
const renderExample = (bilingual: boolean) =>
  EXAMPLE_CUES.map((cue, i) => `${i + 1}\n${cue.timing}\n${bilingual ? cue.en + "\n" + cue.es : cue.en}`).join("\n\n");

const pages = {
  "/merge-srt-files/": {
    format: "srt" as const,
    title: "Merge SRT Files",
    subtitle: "Combine two SRT tracks into one bilingual subtitle file.",
    steps: [
      ["Add both SRT files", "Load or paste the original-language SRT and its translation. Both should be timed to the same cut of the video."],
      ["Review the timing", "The merger pairs cues by their time ranges and snaps up to half a second of drift, keeping the original track's start time. Check lines where one track starts earlier or splits a sentence differently."],
      ["Download your SRT", "SRT comes preselected as the output. The merged file renumbers the cues, keeps SRT's comma-separated milliseconds, and holds the original line and its translation in one cue."],
    ],
    example: {
      id: "srt-timing-example",
      heading: "SRT timestamps before and after the merge",
      lead: "Two SRT tracks whose cues start 200 ms apart, and the bilingual SRT the merger returns. Auto pairing snaps that drift (it allows up to half a second), keeps the original track's start time, extends each cue to the later of the two end times, and stacks the translation under the original line.",
      before: { label: "Track A — the original SRT", text: "1\n00:00:41,000 --> 00:00:44,500\nWe need to leave before dawn.\n\n2\n00:00:46,200 --> 00:00:48,900\nTake the northern pass." },
      second: { label: "Track B — the translated SRT", text: "1\n00:00:41,200 --> 00:00:44,700\nNous devons partir avant l'aube.\n\n2\n00:00:46,000 --> 00:00:49,100\nPrends le col du nord." },
      after: { label: "The merged bilingual SRT", text: "1\n00:00:41,000 --> 00:00:44,700\nWe need to leave before dawn.\nNous devons partir avant l'aube.\n\n2\n00:00:46,200 --> 00:00:49,100\nTake the northern pass.\nPrends le col du nord." },
    },
    questions: [
      ["Can the SRT files have different cue numbers?", "Yes. Pairing uses timestamps, so the cue numbers do not have to match."],
      ["Why are some lines unpaired?", "The files may use different cuts or offsets. Review the preview and adjust mismatched pairs before exporting."],
      ["Can I merge an SRT file with a VTT file?", <>Yes. Load one track of each format — the merger reads both and pairs them by timing, and the download can still be SRT, VTT or ASS. The <a href="/merge-vtt-files/">WebVTT merge page</a> covers the VTT-to-VTT workflow.</>],
    ],
  } satisfies ToolPage,
  "/merge-vtt-files/": {
    format: "vtt" as const,
    title: "Merge VTT Files",
    subtitle: "Join two WebVTT tracks and export a bilingual VTT file.",
    steps: [
      ["Load the WebVTT tracks", "Add the original and translated .vtt files, or paste their text. You can also mix a VTT track with an SRT track — the pairing works the same."],
      ["Check overlapping cues", "Cues are paired by time range, and up to half a second of drift snaps to the original track's start. Review pairs where the translation spans a different interval from the original."],
      ["Export WebVTT", "VTT comes preselected for the download. The output keeps the WEBVTT header and dot-separated milliseconds, ready for HTML5 video and web players."],
    ],
    example: {
      id: "vtt-timing-example",
      heading: "WebVTT cues before and after the merge",
      lead: "Two WebVTT tracks whose cues start 200 ms apart, and the bilingual VTT that comes back. Each merged cue keeps the original track's start time and extends to the later end time; the file keeps its WEBVTT header, gets clean cue numbers and dot-separated milliseconds throughout.",
      before: { label: "Track A — the original WebVTT", text: "WEBVTT\n\n00:00:05.000 --> 00:00:07.500\nThe studio is quiet tonight.\n\n00:00:08.100 --> 00:00:10.400\nWe start recording now." },
      second: { label: "Track B — the translated WebVTT", text: "WEBVTT\n\n00:00:05.200 --> 00:00:07.800\nEl estudio está en silencio esta noche.\n\n00:00:08.300 --> 00:00:10.900\nEmpezamos a grabar ahora." },
      after: { label: "The merged bilingual VTT", text: "WEBVTT\n\n1\n00:00:05.000 --> 00:00:07.800\nThe studio is quiet tonight.\nEl estudio está en silencio esta noche.\n\n2\n00:00:08.100 --> 00:00:10.900\nWe start recording now.\nEmpezamos a grabar ahora." },
    },
    questions: [
      ["Can I merge VTT and SRT together?", <>Yes. The tool reads both formats and lets you choose VTT, SRT or ASS for the merged output. Working with two SRT files instead? The <a href="/merge-srt-files/">SRT merge page</a> steps through that pair.</>],
      ["Will the result work as a browser subtitle track?", "The VTT download uses WebVTT time syntax. Test the result with your video player after checking the paired cues."],
    ],
  } satisfies ToolPage,
  "/ai-subtitle-translator/": {
    format: null,
    title: "AI Subtitle Translator",
    subtitle: "Translate an SRT or VTT file and download both languages with the original timing.",
    steps: [
      ["Choose a subtitle file", "Upload an SRT or VTT file, or load the sample to see the workflow."],
      ["Choose the target language", "Pick the language for the second line. Sign in with Google when prompted — AI translation runs on an eligible plan."],
      ["Download the bilingual file", "Each translation is added under its original line with the timing untouched. Review names and terminology before publishing."],
    ],
    example: {
      id: "translation-example",
      heading: "SRT before and after translation",
      lead: "A two-cue SRT file as the AI SRT translator receives it, and the bilingual file it returns. Every cue number and timestamp is unchanged; each Spanish line is added directly under its English cue.",
      before: { label: "Before — the SRT you upload", text: renderExample(false) },
      after: { label: "After — the bilingual SRT you download", text: renderExample(true) },
    },
    questions: [
      ["Does the AI keep the original timeline?", "Yes. The AI subtitles translator never re-times your file: cue numbers and timestamps stay exactly as uploaded, and each translation is placed under its original line inside the same cue. The bilingual file plays against the same video without re-syncing."],
      ["What formats can I translate?", <>Upload an SRT or VTT file — both formats are supported, and the download keeps your file's format. Already have both languages? You can <a href="/merge-srt-files/">merge SRT files</a> or <a href="/merge-vtt-files/">merge VTT files</a> for free.</>],
      ["How is the bilingual output structured?", "Each cue keeps its original line on top with the translation directly beneath it, as in the example above. VTT downloads keep the WEBVTT header and their timing syntax."],
      ["Does translation happen on my device?", "AI translation sends subtitle text to the translation service. The two-file merger runs locally in your browser."],
    ],
  } satisfies ToolPage,
};

export function SubtitleToolPage({ route, config }: NativeRouteProps) {
  const page: ToolPage = pages[route.path as keyof typeof pages];
  const t = uiStringsFor(config.language);
  return (
    <>
      <SiteHeader config={config} currentPath={route.path} />
      <main id="main">
        <HeroTool id="tool" title={<><span className="ss-hero-title">{page.title}</span><span className="ss-hero-subtitle">{page.subtitle}</span></>}>
          {page.format
            ? <MergeTool t={t} preferredFormat={page.format} />
            : <HomeTranslateTool active returnTo={route.path} />}
        </HeroTool>
        <div className="ss-home-guide ss-container">
          <section className="ss-guide-section">
            <h2>How to use this tool</h2>
            <ol className="ss-guide-steps">
              {page.steps.map(([title, body], index) => <li key={title}><span>0{index + 1}</span><h3>{title}</h3><p>{body}</p></li>)}
            </ol>
          </section>
          {page.example ? (
            <section id={page.example.id} className="ss-guide-section" aria-labelledby={page.example.id + "-heading"}>
              <h2 id={page.example.id + "-heading"}>{page.example.heading}</h2>
              <p>{page.example.lead}</p>
              <div className="ss-guide-example">
                {[page.example.before, ...(page.example.second ? [page.example.second] : []), page.example.after].map(panel => (
                  <figure key={panel.label} className="ss-example-output">
                    <figcaption>{panel.label}</figcaption>
                    <pre><code>{panel.text}</code></pre>
                  </figure>
                ))}
              </div>
            </section>
          ) : null}
          <section className="ss-guide-section ss-guide-faq">
            <h2>Frequently asked questions</h2>
            <div className="ss-guide-answers">
              {page.questions.map(([title, body]) => <article key={title}><h3>{title}</h3><p>{body}</p></article>)}
              {page.format ? (
                <article>
                  <h3>What if I only have one file?</h3>
                  <p>Use the <a href="/ai-subtitle-translator/">AI Subtitle Translator</a> to create a second language from your {page.format.toUpperCase()} file and download both languages together.</p>
                </article>
              ) : (
                <article>
                  <h3>How much does translation cost?</h3>
                  <p>Compare <a href="/pricing/">translation plans and credit packs</a> to see how many files each option covers.</p>
                </article>
              )}
            </div>
          </section>
          <RelatedSubtitleTools currentPath={route.path} />
        </div>
      </main>
      <SiteFooter config={config} />
    </>
  );
}
