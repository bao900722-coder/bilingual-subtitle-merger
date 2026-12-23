// The words the site's own code writes, in every language the site serves.
//
// Page copy lives in content/*.json. Everything else a visitor reads comes
// from here: a tool's labels, buttons, placeholders, progress and result
// states, error messages and their fixes, aria-labels, the header's and the
// footer's own words. A component never writes a sentence inline.
//
// How a page uses it: the page (a server component) knows its language
// (the resolved locale's code, or siteConfig.language) and passes
// `uiStringsFor(language)` to its "use client" tool as a prop; the tool
// renders `t.someKey`. This module imports nothing, so a client component
// that does import it ships only these strings, never lib/site-config.json.
// A new language is then a data change: add its entry below and its pages
// under /{code}/, and no component changes.

/** Every string the site's code uses, in the primary language. */
const primary = {
  // Merge tool
  trackALabel: "Track A · original language",
  trackBLabel: "Track B · second language",
  trackAName: "Track A",
  trackBName: "Track B",
  trackAHint: "Paste or drop the first subtitle file — SRT or VTT",
  trackBHint: "Paste or drop the second subtitle file — SRT or VTT",
  trackAPaste: "Track A subtitle text — paste SRT or VTT content here",
  trackBPaste: "Track B subtitle text — paste SRT or VTT content here",
  parsedLine: "{cues} cues · {kind}",
  chooseFile: "Choose file",
  fileAriaA: "Choose the Track A subtitle file",
  fileAriaB: "Choose the Track B subtitle file",
  toolLabel: "Bilingual subtitle merge",
  moreOptionsLabel: "More options",
  outputFormatLabel: "Output format",
  formatSrt: "SRT",
  formatVtt: "VTT",
  toleranceLabel: "Pairing tolerance",
  toleranceAuto: "Auto (snap drift up to 500 ms)",
  toleranceStrict: "Strict",
  primaryIdle: "Add both files to merge",
  primaryReady: "Merge these two subtitles",
  primaryWorking: "Pairing cues…",
  progressLabel: "Merge progress",
  hintMissing: "{name} is still missing — the merge needs both tracks.",
  hintBothMissing: "Paste a subtitle into each track to merge.",
  stagePair: "Pairing cues…",
  stageDone: "Merged — check the pairs below.",
  resultTitle: "Bilingual file ready",
  statsLine: "{total} cues · {pairs} {pairWord} · {unpaired} unpaired",
  pairSingular: "pair",
  pairPlural: "pairs",
  driftSnapped: "drift snapped within {ms} ms",
  unpairedNote: "{count} cue had no partner in the other track and kept its own line.",
  unpairedNotePlural: "{count} cues had no partner in the other track and kept their own line.",
  fixHint: "Split the pair or pair the lines by hand — the download follows your fixes.",
  unpairLabel: "Split this pair",
  pairNearestLabel: "Pair with the nearest line",
  pairNothingLabel: "No unmatched line on the other track",
  previewMore: "+ {count} more cues in the download",
  download: "Download {name}",
  downloadAlt: "Also download {name}",
  mergeAgain: "Clear and merge another pair",
  errNotSubtitle:
    "{name} is not an SRT or VTT subtitle file. Export the track as .srt or .vtt and try again.",
  errTooLarge:
    "{name} is over the {limit} free limit. Trim the file or split it into parts.",
  errTooManyCues:
    "{name} has {count} cues — a free merge takes up to {limit} per track. Trim the file or split it into parts.",
  errReadFailed:
    "{name} could not be read. The file is kept — check the connection and try again.",
  errGeneric:
    "The merge failed. Both tracks are kept in place — press merge to try again.",
  // Header / footer
  skipToContent: "Skip to content",
  navAria: "Main",
  menuOpen: "Menu",
  menuClose: "Close",
  homeNavLabel: "Bilingual Merger",
  // Contact form
  contactName: "Your name",
  contactEmail: "Your email",
  contactMessage: "Your message",
  contactSend: "Send message",
  contactSending: "Sending…",
  contactOk: "Thanks — your message was sent. We reply to the address you gave.",
  contactStored: "Thanks — your message was stored. We reply to the address you gave.",
  contactFail:
    "Sending failed — your message is still in the form. Check the connection and try again.",
  contactShort: "Please write a little more so we can help.",
  contactStatusAria: "Message status",
  contactRateLimited:
    "Too many messages just now. Wait a minute and send again — your text is still in the form.",
  contactStorageUnavailable:
    "The message could not be stored just now. Try again in a moment — your text is still in the form.",
  onThisPage: "On this page",
  // Pricing cards
  planRecommended: "Recommended",
  billingToggleLabel: "Billing period",
  billingMonthly: "Monthly billing",
  billingYearly: "Yearly billing",
  billingSave: "Save {amount} compared to monthly",
  billedYearlyNote: "billed {amount} yearly",
  priceFree: "free",
  pricePerMonth: "per month",
  pricePerMonthEquivalent: "per month equivalent",
  priceOnce: "once",
  pricingFaqTitle: "Billing questions",
  lastChecked: "Checked {date}",
} satisfies Record<string, string>;

export type UiStringKey = keyof typeof primary;
export type UiStrings = Record<UiStringKey, string>;

/** Each secondary language, keyed by its locale code ("es", "pt"). Written
 * for that market, not translated word for word: its examples, units and
 * genres are the ones its visitors know. A key left out shows the primary
 * text, which QA reports on that locale's pages. */
const translations: Record<string, Partial<UiStrings>> = {
};

/** The strings of one language, the primary text filling any key it lacks. */
export function uiStringsFor(language: string): UiStrings {
  const code = (language || "").trim().toLowerCase();
  const own = translations[code] ?? translations[code.split("-")[0]] ?? {};
  return { ...primary, ...own } as UiStrings;
}

/** Fill "{name}" slots: formatMessage(t.toolErrorTooLarge, { limit: "50 MB" }). */
export function formatMessage(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (slot, name: string) => (name in values ? String(values[name]) : slot));
}

/** A number as this language writes it (1,234.5 or 1.234,5). */
export function formatNumber(value: number, language: string, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(language || "en", options).format(value);
}

/** A price in its own currency, as this language writes it (R$ 29,90, 9,99 €). */
export function formatPrice(amount: number, currency: string, language: string): string {
  return new Intl.NumberFormat(language || "en", { style: "currency", currency }).format(amount);
}
