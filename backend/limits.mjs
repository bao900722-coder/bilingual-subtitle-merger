// The plan limits for the metered translation lane — the single source the
// auth/plan endpoint and the /api/translate route both read. The merge itself
// stays free and unlimited (on the device); only AI translation is metered.
// No cue cap: the contract fixes none.
const MIB = 1024 * 1024;

export const LIMITS = {
  free: { translations_per_month: 0, max_file_bytes: 50 * MIB },
  translator: { translations_per_month: 30, max_file_bytes: 50 * MIB },
  "translator-annual": { translations_per_month: 30, max_file_bytes: 50 * MIB },
  studio: { translations_per_month: 120, max_file_bytes: 100 * MIB, batch_size: 20 },
  "studio-annual": { translations_per_month: 110, max_file_bytes: 100 * MIB, batch_size: 20 },
  "pack-10": { translations_total: 10, max_file_bytes: 50 * MIB },
};

// The monthly quota period, UTC, "YYYY-MM": translation_usage is keyed on it.
export const currentPeriod = () => new Date().toISOString().slice(0, 7);

// pack-10 is a one-time grant, not a subscription: its quota lives in
// translation_grants (total 10, never expires), every other tier in
// translation_usage per period.
export const isPackTier = (plan) => plan === "pack-10";
