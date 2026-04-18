import type {
  CallNode,
  PrestateAccountState,
  PrestateTrace,
  TraceLog,
  TraceResult,
  TxContext,
} from "./types.js";

const CALL_OPS = new Set(["CALL", "STATICCALL", "DELEGATECALL", "CALLCODE", "CREATE", "CREATE2"]);
const RETURN_OPS = new Set(["RETURN", "REVERT", "STOP", "SELFDESTRUCT", "INVALID"]);

function stackAddr(word: string): string {
  const raw = word.replace(/^0x/, "").padStart(40, "0");
  return `0x${raw.slice(-40)}`;
}

function ensureHex(word: string): string {
  return word.startsWith("0x") ? word : `0x${word}`;
}

function toHex(n: number): string {
  return `0x${n.toString(16)}`;
}

interface FrameInfo {
  node: CallNode;
  startGas: number;
  depth: number;
}

/**
 * Build a CallNode tree from EVM struct logs (opcode-level trace).
 *
 * Used when the RPC only supports the default struct log tracer and not
 * Geth's `callTracer` — the primary real-world case is Hardhat v3.
 *
 * Tracks CALL/STATICCALL/DELEGATECALL/CREATE opcodes and their corresponding
 * RETURN/REVERT/STOP to reconstruct the call hierarchy.
 */
export function buildCallTreeFromStructLogs(trace: TraceResult, tx: TxContext): CallNode {
  const root: CallNode = {
    type: "CALL",
    from: tx.from,
    to: tx.to,
    value: tx.value,
    gas: tx.gas,
    gasUsed: toHex(trace.gas),
    input: tx.input,
    output: trace.returnValue ? ensureHex(trace.returnValue) : undefined,
    error: trace.failed ? "execution reverted" : undefined,
    calls: [],
  };

  const stack: FrameInfo[] = [{ node: root, startGas: Number.parseInt(tx.gas, 16) || 0, depth: 1 }];
  const logs = trace.structLogs;

  for (let i = 0; i < logs.length; i++) {
    const log = logs[i] as TraceLog;

    // Align the stack to the opcode's depth: pop any frames whose context has
    // already returned (e.g., a precompile CALL never entered a child frame,
    // or a nested RETURN happened without us popping yet).
    while (stack.length > 1 && (stack[stack.length - 1] as FrameInfo).depth > log.depth) {
      stack.pop();
    }

    if (RETURN_OPS.has(log.op)) {
      const top = stack[stack.length - 1] as FrameInfo;
      if (top.depth === log.depth) {
        if (log.op === "REVERT") top.node.error = "execution reverted";
        top.node.gasUsed = toHex(Math.max(0, top.startGas - log.gas));
      }
      continue;
    }

    if (CALL_OPS.has(log.op) && log.stack) {
      const child = extractCallFromStack(log, stack);
      if (!child) continue;
      const parent = stack[stack.length - 1] as FrameInfo;
      if (!parent.node.calls) parent.node.calls = [];
      parent.node.calls.push(child.node);

      const next = logs[i + 1];
      const startsNewFrame = next?.depth === log.depth + 1;
      if (startsNewFrame) {
        child.depth = log.depth + 1;
        stack.push(child);
      }
      // Otherwise the call never entered a child context (precompile, EOA,
      // early failure) — leave it as a leaf; gasUsed stays undefined.
    }
  }

  cleanEmptyCalls(root);
  return root;
}

/**
 * Stack layout at a CALL-type opcode (top of stack = last element):
 *   CALL/CALLCODE:            gas, to, value, inOffset, inSize, outOffset, outSize
 *   STATICCALL/DELEGATECALL:  gas, to, inOffset, inSize, outOffset, outSize
 *   CREATE:                   value, offset, size
 *   CREATE2:                  value, offset, size, salt
 */
function extractCallFromStack(log: TraceLog, callStack: FrameInfo[]): FrameInfo | null {
  const s = log.stack;
  if (!s || s.length === 0) return null;

  const parent = callStack[callStack.length - 1] as FrameInfo;
  let type = log.op;
  let to: string | undefined;
  let value: string | undefined;
  let gas: string | undefined;

  const len = s.length;

  switch (log.op) {
    case "CALL":
    case "CALLCODE": {
      if (len < 7) return null;
      const gasWord = s[len - 1] as string;
      const toWord = s[len - 2] as string;
      const valWord = s[len - 3] as string;
      gas = ensureHex(gasWord);
      to = stackAddr(toWord);
      value = ensureHex(valWord);
      break;
    }
    case "STATICCALL":
    case "DELEGATECALL": {
      if (len < 6) return null;
      const gasWord = s[len - 1] as string;
      const toWord = s[len - 2] as string;
      gas = ensureHex(gasWord);
      to = stackAddr(toWord);
      value = "0x0";
      break;
    }
    case "CREATE": {
      if (len < 3) return null;
      const valWord = s[len - 1] as string;
      value = ensureHex(valWord);
      gas = toHex(log.gas);
      type = "CREATE";
      to = undefined;
      break;
    }
    case "CREATE2": {
      if (len < 4) return null;
      const valWord = s[len - 1] as string;
      value = ensureHex(valWord);
      gas = toHex(log.gas);
      type = "CREATE2";
      to = undefined;
      break;
    }
    default:
      return null;
  }

  const from =
    log.op === "DELEGATECALL"
      ? (parent.node.from ?? "")
      : (parent.node.to ?? parent.node.from ?? "");

  const node: CallNode = {
    type: type.toUpperCase(),
    from,
    to,
    value,
    gas,
    gasUsed: undefined,
    input: undefined,
    output: undefined,
    calls: [],
  };

  const startGas = gas ? Number.parseInt(gas, 16) || 0 : log.gas;
  return { node, startGas, depth: log.depth + 1 };
}

function cleanEmptyCalls(node: CallNode): void {
  if (node.calls && node.calls.length === 0) {
    node.calls = undefined;
  } else if (node.calls) {
    for (const child of node.calls) {
      cleanEmptyCalls(child);
    }
  }
}

/**
 * Build a PrestateTrace (pre/post state diff) from EVM struct logs by tracking
 * SLOAD/SSTORE opcodes. Best-effort approximation — struct logs don't contain
 * the full pre/post state that a native prestateTracer would give.
 */
export function buildPrestateFromStructLogs(
  trace: TraceResult,
  tx: TxContext,
): PrestateTrace | null {
  const pre: Record<string, PrestateAccountState> = {};
  const post: Record<string, PrestateAccountState> = {};

  const storageReads: Record<string, Record<string, string>> = {};
  const storageWrites: Record<string, Record<string, string>> = {};

  const addressByDepth: Record<number, string> = {};
  addressByDepth[1] = tx.to.toLowerCase();

  for (const log of trace.structLogs) {
    const currentAddr = addressByDepth[log.depth] ?? tx.to.toLowerCase();

    if (log.op === "SLOAD" && log.stack && log.storage) {
      const slot = log.stack[log.stack.length - 1];
      if (slot !== undefined) {
        const addr = currentAddr;
        if (!storageReads[addr]) storageReads[addr] = {};
        const hexSlot = ensureHex(slot);
        const rawSlot = slot.replace(/^0x/, "");
        const storageVal = log.storage[rawSlot];
        if (storageVal) {
          (storageReads[addr] as Record<string, string>)[hexSlot] = ensureHex(storageVal);
        }
      }
    }

    if (log.op === "SSTORE" && log.stack) {
      const len = log.stack.length;
      if (len >= 2) {
        const slot = log.stack[len - 1];
        const val = log.stack[len - 2];
        if (slot !== undefined && val !== undefined) {
          const addr = currentAddr;
          if (!storageWrites[addr]) storageWrites[addr] = {};
          const hexSlot = ensureHex(slot);
          (storageWrites[addr] as Record<string, string>)[hexSlot] = ensureHex(val);

          const addrReads = storageReads[addr];
          if ((!addrReads || !addrReads[hexSlot]) && log.storage) {
            if (!storageReads[addr]) storageReads[addr] = {};
            const rawSlot = slot.replace(/^0x/, "");
            const storageVal = log.storage[rawSlot];
            if (storageVal) {
              (storageReads[addr] as Record<string, string>)[hexSlot] = ensureHex(storageVal);
            }
          }
        }
      }
    }

    if (CALL_OPS.has(log.op) && log.stack) {
      const len = log.stack.length;
      if (log.op === "CALL" || log.op === "CALLCODE" || log.op === "STATICCALL") {
        const toWord = len >= 2 ? log.stack[len - 2] : undefined;
        if (toWord) {
          addressByDepth[log.depth + 1] = stackAddr(toWord);
        }
      } else if (log.op === "DELEGATECALL") {
        addressByDepth[log.depth + 1] = currentAddr;
      }
    }
  }

  for (const [addr, slots] of Object.entries(storageReads)) {
    if (!pre[addr]) pre[addr] = {};
    (pre[addr] as PrestateAccountState).storage = slots;
  }

  for (const [addr, slots] of Object.entries(storageWrites)) {
    if (!post[addr]) post[addr] = {};
    const preStorage = storageReads[addr] ?? {};
    (post[addr] as PrestateAccountState).storage = { ...preStorage, ...slots };
  }

  for (const addr of Object.keys(storageWrites)) {
    if (!pre[addr]) pre[addr] = {};
    const preEntry = pre[addr] as PrestateAccountState;
    if (!preEntry.storage) preEntry.storage = storageReads[addr] ?? {};
  }

  const sender = tx.from.toLowerCase();
  const receiver = tx.to.toLowerCase();
  if (!pre[sender]) pre[sender] = {};
  if (!post[sender]) post[sender] = {};
  if (!pre[receiver]) pre[receiver] = {};
  if (!post[receiver]) post[receiver] = {};

  if (Object.keys(pre).length === 0 && Object.keys(post).length === 0) {
    return null;
  }

  return { pre, post };
}
