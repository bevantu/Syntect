// Adapted from stablyai/orca at c18317f68d99db1dccf1c8138284dbd1d26d0984; MIT (see vendor/orca/LICENSE).
// Only isRecord is retained for the Antigravity tool argument normalizer.
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
