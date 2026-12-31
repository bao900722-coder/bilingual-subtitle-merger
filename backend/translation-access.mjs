// Optional, account-scoped access for the site owner to test translation.
// Google sign-in requires a verified email before creating a session.
export function isTranslationTester(user, env) {
  const allowed = String(env.TRANSLATION_TEST_EMAIL ?? "").trim().toLowerCase();
  return Boolean(allowed && user?.email && String(user.email).trim().toLowerCase() === allowed);
}

export const TEST_TRANSLATION_LIMITS = {
  translations_per_month: 10,
  max_file_bytes: 1024 * 1024,
};
