export type {
  AnalyzeTxInput,
  AnalyzeTxLog,
  CallNode,
  ContractInfo,
  PrestateAccountState,
  PrestateTrace,
  TraceLog,
  TraceResult,
  TxAnalysis,
  TxAnalysisSection,
  TxContext,
} from "./types.js";

export {
  collectAddresses,
  countByType,
  countCalls,
  countReverts,
  hexToGas,
  normalizeGethCallTrace,
  normalizeParityCallTrace,
} from "./callTree.js";
export type { ParityTrace } from "./callTree.js";

export { buildCallTreeFromStructLogs, buildPrestateFromStructLogs } from "./structLogs.js";

export { fetchContractInfo, fetchContractInfoBatch } from "./contracts.js";
export type { FetchContractInfoOptions } from "./contracts.js";

export { isUnsupportedTraceError } from "./errors.js";

export { loadCallTrace, loadPrestateTrace, loadRawTrace } from "./fetchers.js";
export type { TraceRpcClient } from "./fetchers.js";

export { analyzeTx } from "./analyze.js";
