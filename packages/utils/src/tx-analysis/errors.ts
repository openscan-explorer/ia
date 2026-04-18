/**
 * Classify an error message as "the RPC does not support this trace method".
 * Covers the common wording across geth, erigon, nethermind and hosted providers.
 */
export function isUnsupportedTraceError(msg: string): boolean {
  return /method not found|not supported|unsupported|does not exist/i.test(msg);
}
