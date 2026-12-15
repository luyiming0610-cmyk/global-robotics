export function campaignLink(
  origin: string | null,
  path: string,
  params: Record<string, string>,
): string {
  if (
    !origin ||
    !path.startsWith("/") ||
    path.startsWith("//") ||
    path.includes("\\") ||
    !params.utm_source?.trim() ||
    !params.utm_medium?.trim() ||
    !params.utm_campaign?.trim()
  )
    return "";
  try {
    const result = new URL(path, origin);
    const pathname = decodeURIComponent(result.pathname);
    if (result.origin !== origin || /^\/(admin|api|quotation|rfq)(\/|$)/i.test(pathname)) return "";
    for (const [key, value] of Object.entries(params)) {
      if (value.trim()) result.searchParams.set(key, value.trim());
      else result.searchParams.delete(key);
    }
    return result.toString();
  } catch {
    return "";
  }
}
