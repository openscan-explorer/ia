export interface TraceLog {
  pc: number;
  op: string;
  gas: number;
  gasCost: number;
  depth: number;
  stack: string[];
  memory?: string[];
  storage?: Record<string, string>;
}

export interface TraceResult {
  gas: number;
  failed: boolean;
  returnValue: string;
  structLogs: TraceLog[];
}

export interface CallNode {
  type: string;
  from: string;
  to?: string;
  value?: string;
  gas?: string;
  gasUsed?: string;
  input?: string;
  output?: string;
  error?: string;
  revertReason?: string;
  calls?: CallNode[];
}

export interface PrestateAccountState {
  balance?: string;
  nonce?: number;
  code?: string;
  storage?: Record<string, string>;
}

export interface PrestateTrace {
  pre: Record<string, PrestateAccountState>;
  post: Record<string, PrestateAccountState>;
}

export interface ContractInfo {
  name?: string;
  // biome-ignore lint/suspicious/noExplicitAny: ABI entries are dynamic
  abi?: any[];
}

export interface TxContext {
  from: string;
  to: string;
  value: string;
  gas: string;
  input: string;
}

export interface TxAnalysisSection<T> {
  data: T | null;
  error: string | null;
}

export interface TxAnalysis {
  callTree: TxAnalysisSection<CallNode>;
  prestate: TxAnalysisSection<PrestateTrace>;
  rawTrace: TxAnalysisSection<TraceResult>;
  contracts: Record<string, ContractInfo>;
  addresses: string[];
  analytics?: {
    totalCalls: number;
    reverts: number;
    byType: Record<string, number>;
  };
}

export interface AnalyzeTxLog {
  address?: string;
  topics?: string[];
  data?: string;
}

export interface AnalyzeTxInput {
  txHash: string;
  chainId: number;
  rpcUrls?: string[];
  logs?: AnalyzeTxLog[];
  include?: {
    callTree?: boolean;
    prestate?: boolean;
    rawTrace?: boolean;
    contracts?: boolean;
  };
  etherscanKey?: string;
  signal?: AbortSignal;
}
