export function lineageEntriesEnabled(): boolean {
  const value = process.env.CDSS_LINEAGE_ENTRIES?.trim().toLowerCase();
  return value === "on" || (value !== "off" && process.env.NODE_ENV === "production");
}
