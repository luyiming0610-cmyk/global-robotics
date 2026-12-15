/** Compare the complete browser Origin with the configured public site origin. */
export function isPublicSameOrigin(
  origin: string | null,
  configured: string | undefined,
  requestUrl: string,
) {
  if (!origin) return false;
  try {
    const expected = new URL(configured ?? requestUrl);
    const provided = new URL(origin);
    return (
      ["http:", "https:"].includes(expected.protocol) &&
      ["http:", "https:"].includes(provided.protocol) &&
      provided.origin === origin &&
      provided.origin === expected.origin
    );
  } catch {
    return false;
  }
}
