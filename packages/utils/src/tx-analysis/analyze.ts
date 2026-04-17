import { collectAddresses, countByType, countCalls, countReverts } from "./callTree.js";
import { fetchContractInfoBatch } from "./contracts.js";
import { isUnsupportedTraceError } from "./errors.js";
import { loadCallTrace, loadPrestateTrace, loadRawTrace, type TraceRpcClient } from "./fetchers.js";
import type { AnalyzeTxInput, TxAnalysis } from "./types.js";

interface SectionOutcome<T> {
  data: T | null;
  error: string | null;
}

async function runSection<T>(loader: () => Promise<T | null>): Promise<SectionOutcome<T>> {
  try {
    const data = await loader();
    return { data, error: data ? null : "not supported" };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      data: null,
      error: isUnsupportedTraceError(message) ? "not supported" : message,
    };
  }
}

async function resolveClient(input: AnalyzeTxInput): Promise<TraceRpcClient> {
  if (!input.rpcUrls || input.rpcUrls.length === 0) {
    throw new Error("analyzeTx: rpcUrls is required when a client is not provided");
  }
  // biome-ignore lint/suspicious/noExplicitAny: peer dep imported dynamically
  const nc = (await import("@openscan/network-connectors")) as any;
  return nc.ClientFactory.createClient(input.chainId, {
    type: "fallback",
    rpcUrls: input.rpcUrls,
  }) as TraceRpcClient;
}

/**
 * High-level "debug a transaction" orchestrator.
 *
 * Composes trace loaders, contract enrichment, and call-tree analytics into
 * a single call that CLI commands, LangChain tools, and agent skills can
 * consume directly.
 *
 * Each optional section returns its own error rather than throwing, so a
 * partial result is still useful when one trace method isn't supported.
 */
export async function analyzeTx(input: AnalyzeTxInput): Promise<TxAnalysis> {
  const include = {
    callTree: input.include?.callTree ?? true,
    prestate: input.include?.prestate ?? false,
    rawTrace: input.include?.rawTrace ?? false,
    contracts: input.include?.contracts ?? true,
  };

  const client = await resolveClient(input);
  const close = (client as unknown as { close?: () => Promise<void> }).close;

  try {
    const [callTree, prestate, rawTrace] = await Promise.all([
      include.callTree
        ? runSection(() => loadCallTrace(client, input.txHash))
        : Promise.resolve<SectionOutcome<import("./types.js").CallNode>>({
            data: null,
            error: null,
          }),
      include.prestate
        ? runSection(() => loadPrestateTrace(client, input.txHash))
        : Promise.resolve<SectionOutcome<import("./types.js").PrestateTrace>>({
            data: null,
            error: null,
          }),
      include.rawTrace
        ? runSection(() => loadRawTrace(client, input.txHash))
        : Promise.resolve<SectionOutcome<import("./types.js").TraceResult>>({
            data: null,
            error: null,
          }),
    ]);

    const addressSet = new Set<string>();
    if (callTree.data) {
      for (const a of collectAddresses(callTree.data)) addressSet.add(a);
    }
    if (input.logs) {
      for (const log of input.logs) {
        const addr = log.address?.toLowerCase();
        if (addr) addressSet.add(addr);
      }
    }
    const addresses = Array.from(addressSet);

    let contracts: Record<string, import("./types.js").ContractInfo> = {};
    if (include.contracts && addresses.length > 0) {
      contracts = await fetchContractInfoBatch(addresses, input.chainId, {
        signal: input.signal,
        etherscanKey: input.etherscanKey,
      });
    }

    const analytics = callTree.data
      ? {
          totalCalls: countCalls(callTree.data),
          reverts: countReverts(callTree.data),
          byType: countByType(callTree.data),
        }
      : undefined;

    return {
      callTree,
      prestate,
      rawTrace,
      contracts,
      addresses,
      analytics,
    };
  } finally {
    if (typeof close === "function") {
      await close.call(client).catch(() => {});
    }
  }
}
