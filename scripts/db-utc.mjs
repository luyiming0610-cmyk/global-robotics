// Preserve PostgreSQL startup options while enforcing UTC.
export function utcDatabaseUrl(connectionString, fallbackOptions = process.env.PGOPTIONS) {
  let url;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error("Invalid PostgreSQL connection configuration");
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol)) {
    throw new Error("Invalid PostgreSQL connection protocol");
  }
  const existing = url.searchParams.get("options") ?? fallbackOptions;
  url.searchParams.set(
    "options",
    [existing, "-c TimeZone=UTC"].filter(Boolean).join(" ")
  );
  return url.toString();
}
