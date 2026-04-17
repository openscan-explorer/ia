import { normalizeGethCallTrace } from "./callTree.js";
import { isUnsupportedTraceError } from "./errors.js";
import { buildCallTreeFromStructLogs, buildPrestateFromStructLogs } from "./structLogs.js";
import type { CallNode, PrestateTrace, TraceResult, TxContext } from "./types.js";

/**
 * Minimal shape of `@openscan/network-connectors` NetworkClient used here.
 * Declared locally so utils stays zero-dep; the peer package's client
 * implicitly satisfies this interface.
 */
export interface TraceRpcClient {
  execute<T>(
    method: string,
    params?: unknown[],
    // biome-ignore lint/suspicious/noExplicitAny: network-connectors StrategyResult shape
  ): Promise<{ success: boolean; data?: T; errors?: any[] }>;
}

interface RpcTx {
  from?: string;
  to?: string;
  value?: string;
  gas?: string;
  input?: string;
}

async function getTxContext(client: TraceRpcClient, txHash: string): Promise<TxContext | null> {
  const res = await client.execute<RpcTx | null>("eth_getTransactionByHash", [txHash]);
  if (!res.success || !res.data) return null;
  const tx = res.data;
  return {
    from: tx.from ?? "",
    to: tx.to ?? "",
    value: tx.value ?? "0x0",
    gas: tx.gas ?? "0x0",
    input: tx.input ?? "0x",
  };
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Load the call tree for a transaction.
 *
 * Tries Geth's `callTracer` first. If the node responds with an
 * "unsupported" style error (e.g., Hardhat v3), falls back to the default
 * struct-log tracer and reconstructs the tree from opcodes.
 *
 * Returns `null` when no trace could be produced.
 */
export async function loadCallTrace(
  client: TraceRpcClient,
  txHash: string,
): Promise<CallNode | null> {
  try {
    const res = await client.execute<unknown>("debug_traceTransaction", [
      txHash,
      { tracer: "callTracer" },
    ]);
    if (res.success && res.data) {
      return normalizeGethCallTrace(res.data);
    }
    const firstError = res.errors?.[0];
    const msg =
      typeof firstError?.error === "string" ? firstError.error : (firstError?.message ?? "");
    if (msg && !isUnsupportedTraceError(msg)) return null;
  } catch (err) {
    if (!isUnsupportedTraceError(errorMessage(err))) throw err;
  }

  const [traceRes, ctx] = await Promise.all([
    client.execute<TraceResult | null>("debug_traceTransaction", [txHash, {}]),
    getTxContext(client, txHash),
  ]);
  const trace = traceRes.success ? (traceRes.data ?? null) : null;
  if (!trace?.structLogs || !ctx) return null;
  return buildCallTreeFromStructLogs(trace, ctx);
}

/**
 * Load the prestate/poststate diff for a transaction.
 *
 * Tries Geth's `prestateTracer` with `diffMode: true`. Falls back to
 * reconstructing a best-effort state diff from SLOAD/SSTORE opcodes in
 * the default struct-log tracer when the native tracer is unsupported.
 */
export async function loadPrestateTrace(
  client: TraceRpcClient,
  txHash: string,
): Promise<PrestateTrace | null> {
  try {
    const res = await client.execute<PrestateTrace | null>("debug_traceTransaction", [
      txHash,
      { tracer: "prestateTracer", tracerConfig: { diffMode: true } },
    ]);
    if (res.success && res.data) return res.data;
    const firstError = res.errors?.[0];
    const msg =
      typeof firstError?.error === "string" ? firstError.error : (firstError?.message ?? "");
    if (msg && !isUnsupportedTraceError(msg)) return null;
  } catch (err) {
    if (!isUnsupportedTraceError(errorMessage(err))) throw err;
  }

  const [traceRes, ctx] = await Promise.all([
    client.execute<TraceResult | null>("debug_traceTransaction", [txHash, {}]),
    getTxContext(client, txHash),
  ]);
  const trace = traceRes.success ? (traceRes.data ?? null) : null;
  if (!trace?.structLogs || !ctx) return null;
  return buildPrestateFromStructLogs(trace, ctx);
}

/**
 * Load the raw opcode-level trace (`debug_traceTransaction` with the default
 * struct-log tracer). Returns `null` if unavailable.
 */
export async function loadRawTrace(
  client: TraceRpcClient,
  txHash: string,
): Promise<TraceResult | null> {
  const res = await client.execute<TraceResult | null>("debug_traceTransaction", [txHash, {}]);
  if (!res.success) return null;
  return res.data ?? null;
}
