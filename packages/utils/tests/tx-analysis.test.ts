import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildCallTreeFromStructLogs,
  collectAddresses,
  countByType,
  countCalls,
  countReverts,
  fetchContractInfo,
  fetchContractInfoBatch,
  hexToGas,
  isUnsupportedTraceError,
  normalizeGethCallTrace,
  normalizeParityCallTrace,
} from "../src/tx-analysis/index.js";
import type { CallNode, ParityTrace, TraceResult } from "../src/tx-analysis/index.js";

describe("normalizeGethCallTrace", () => {
  it("uppercases type and preserves nested calls", () => {
    const raw = {
      type: "call",
      from: "0xA",
      to: "0xB",
      gas: "0x1",
      gasUsed: "0x1",
      calls: [{ type: "staticcall", from: "0xB", to: "0xC", gas: "0x0", gasUsed: "0x0" }],
    };
    const node = normalizeGethCallTrace(raw);
    assert.equal(node.type, "CALL");
    assert.equal(node.calls?.[0]?.type, "STATICCALL");
    assert.equal(node.calls?.[0]?.to, "0xC");
  });

  it("defaults type to CALL when missing", () => {
    const node = normalizeGethCallTrace({ from: "0xA" });
    assert.equal(node.type, "CALL");
    assert.equal(node.from, "0xA");
  });

  it("passes through revertReason", () => {
    const node = normalizeGethCallTrace({ type: "CALL", from: "0xA", revertReason: "bad state" });
    assert.equal(node.revertReason, "bad state");
  });
});

describe("normalizeParityCallTrace", () => {
  it("builds a tree from a flat traceAddress list", () => {
    const traces: ParityTrace[] = [
      {
        type: "call",
        action: { callType: "call", from: "0xA", to: "0xB" },
        result: { gasUsed: "0x1" },
        traceAddress: [],
        subtraces: 2,
      },
      {
        type: "call",
        action: { callType: "staticcall", from: "0xB", to: "0xC" },
        traceAddress: [0],
        subtraces: 0,
      },
      {
        type: "call",
        action: { callType: "delegatecall", from: "0xB", to: "0xD" },
        traceAddress: [1],
        subtraces: 0,
      },
    ];
    const root = normalizeParityCallTrace(traces);
    assert.ok(root);
    assert.equal(root?.type, "CALL");
    assert.equal(root?.calls?.length, 2);
    assert.equal(root?.calls?.[0]?.type, "STATICCALL");
    assert.equal(root?.calls?.[1]?.type, "DELEGATECALL");
  });

  it("returns null on empty input", () => {
    assert.equal(normalizeParityCallTrace([]), null);
  });

  it("returns null when no root trace exists", () => {
    const traces: ParityTrace[] = [
      {
        type: "call",
        action: { from: "0xA" },
        traceAddress: [0],
        subtraces: 0,
      },
    ];
    assert.equal(normalizeParityCallTrace(traces), null);
  });
});

describe("call tree analytics", () => {
  const tree: CallNode = {
    type: "CALL",
    from: "0xAAA",
    to: "0xBBB",
    calls: [
      {
        type: "STATICCALL",
        from: "0xBBB",
        to: "0xCCC",
        error: "execution reverted",
      },
      {
        type: "DELEGATECALL",
        from: "0xBBB",
        to: "0xDDD",
        calls: [
          {
            type: "CALL",
            from: "0xDDD",
            to: "0xEEE",
          },
        ],
      },
    ],
  };

  it("counts calls recursively", () => {
    assert.equal(countCalls(tree), 4);
  });

  it("counts reverts", () => {
    assert.equal(countReverts(tree), 1);
  });

  it("counts by type", () => {
    const counts = countByType(tree);
    assert.deepEqual(counts, { CALL: 2, STATICCALL: 1, DELEGATECALL: 1 });
  });

  it("collects unique lowercased addresses", () => {
    const addrs = collectAddresses(tree).sort();
    assert.deepEqual(addrs, ["0xaaa", "0xbbb", "0xccc", "0xddd", "0xeee"]);
  });
});

describe("hexToGas", () => {
  it("parses plain hex", () => {
    assert.equal(hexToGas("0x5208"), 21000);
  });

  it("accepts hex without 0x prefix", () => {
    assert.equal(hexToGas("5208"), 21000);
  });

  it("returns undefined for falsy input", () => {
    assert.equal(hexToGas(undefined), undefined);
    assert.equal(hexToGas(""), undefined);
  });
});

describe("isUnsupportedTraceError", () => {
  it("matches geth's 'method not found'", () => {
    assert.equal(isUnsupportedTraceError("the method debug_traceTransaction does not exist"), true);
  });

  it("matches 'not supported' phrasing", () => {
    assert.equal(isUnsupportedTraceError("this tracer is not supported"), true);
  });

  it("is case-insensitive", () => {
    assert.equal(isUnsupportedTraceError("UNSUPPORTED feature"), true);
  });

  it("rejects unrelated errors", () => {
    assert.equal(isUnsupportedTraceError("transaction not found"), false);
    assert.equal(isUnsupportedTraceError("insufficient funds"), false);
  });
});

describe("buildCallTreeFromStructLogs", () => {
  it("reconstructs a single-frame root with no sub-calls", () => {
    const trace: TraceResult = {
      gas: 21000,
      failed: false,
      returnValue: "",
      structLogs: [],
    };
    const tree = buildCallTreeFromStructLogs(trace, {
      from: "0xA",
      to: "0xB",
      value: "0x0",
      gas: "0x5208",
      input: "0x",
    });
    assert.equal(tree.type, "CALL");
    assert.equal(tree.from, "0xA");
    assert.equal(tree.to, "0xB");
    assert.equal(tree.gasUsed, "0x5208");
    assert.equal(tree.calls, undefined);
  });

  it("builds a child frame for a CALL opcode and closes it on RETURN", () => {
    const trace: TraceResult = {
      gas: 100,
      failed: false,
      returnValue: "",
      structLogs: [
        {
          pc: 0,
          op: "CALL",
          gas: 1000,
          gasCost: 0,
          depth: 1,
          // Stack bottom → top: outSize, outOffset, inSize, inOffset, value, to, gas
          stack: [
            "0x0",
            "0x0",
            "0x0",
            "0x0",
            "0x0",
            "0x000000000000000000000000000000000000000000000000000000000000aaaa",
            "0x64",
          ],
        },
        { pc: 1, op: "RETURN", gas: 500, gasCost: 0, depth: 2, stack: [] },
      ],
    };
    const tree = buildCallTreeFromStructLogs(trace, {
      from: "0xroot",
      to: "0xparent",
      value: "0x0",
      gas: "0x3e8",
      input: "0x",
    });
    assert.equal(tree.calls?.length, 1);
    const child = tree.calls?.[0];
    assert.equal(child?.type, "CALL");
    assert.equal(child?.to, "0x000000000000000000000000000000000000aaaa");
    assert.equal(child?.from, "0xparent");
  });

  it("marks the root as reverted when trace.failed is true", () => {
    const trace: TraceResult = {
      gas: 21000,
      failed: true,
      returnValue: "",
      structLogs: [],
    };
    const tree = buildCallTreeFromStructLogs(trace, {
      from: "0xA",
      to: "0xB",
      value: "0x0",
      gas: "0x5208",
      input: "0x",
    });
    assert.equal(tree.error, "execution reverted");
  });

  it("treats a CALL with no child-context as a leaf and does not corrupt the parent frame", () => {
    // CALL at depth 1 followed by RETURN at depth 1 — the target was a
    // precompile / EOA / early-failing call that never entered a child frame.
    // The naive implementation would push a frame on CALL and pop it on the
    // parent's RETURN, losing the parent's gasUsed annotation.
    const trace: TraceResult = {
      gas: 500,
      failed: false,
      returnValue: "",
      structLogs: [
        {
          pc: 0,
          op: "CALL",
          gas: 1000,
          gasCost: 0,
          depth: 1,
          stack: [
            "0x0",
            "0x0",
            "0x0",
            "0x0",
            "0x0",
            "0x000000000000000000000000000000000000000000000000000000000000dead",
            "0x64",
          ],
        },
        { pc: 1, op: "RETURN", gas: 500, gasCost: 0, depth: 1, stack: [] },
      ],
    };
    const tree = buildCallTreeFromStructLogs(trace, {
      from: "0xroot",
      to: "0xparent",
      value: "0x0",
      gas: "0x3e8",
      input: "0x",
    });
    assert.equal(tree.calls?.length, 1);
    const child = tree.calls?.[0];
    assert.equal(child?.to, "0x000000000000000000000000000000000000dead");
    assert.equal(child?.calls, undefined);
    // Root's RETURN at depth 1 should annotate the root (not a phantom child).
    assert.equal(tree.gasUsed, "0x1f4");
  });

  it("re-aligns after a nested RETURN so a later sibling CALL attaches to the right parent", () => {
    // depth 1: CALL → depth 2: CALL → depth 3: RETURN → depth 2: CALL
    // The second CALL at depth 2 should be a sibling of the first CALL, both
    // children of the root — not a child of the popped depth-3 frame.
    const callStack = [
      "0x0",
      "0x0",
      "0x0",
      "0x0",
      "0x0",
      "0x000000000000000000000000000000000000000000000000000000000000aaaa",
      "0x64",
    ];
    const trace: TraceResult = {
      gas: 500,
      failed: false,
      returnValue: "",
      structLogs: [
        { pc: 0, op: "CALL", gas: 1000, gasCost: 0, depth: 1, stack: callStack },
        { pc: 1, op: "CALL", gas: 800, gasCost: 0, depth: 2, stack: callStack },
        { pc: 2, op: "RETURN", gas: 700, gasCost: 0, depth: 3, stack: [] },
        { pc: 3, op: "CALL", gas: 600, gasCost: 0, depth: 2, stack: callStack },
        { pc: 4, op: "RETURN", gas: 500, gasCost: 0, depth: 3, stack: [] },
        { pc: 5, op: "RETURN", gas: 400, gasCost: 0, depth: 2, stack: [] },
      ],
    };
    const tree = buildCallTreeFromStructLogs(trace, {
      from: "0xroot",
      to: "0xparent",
      value: "0x0",
      gas: "0x3e8",
      input: "0x",
    });
    assert.equal(tree.calls?.length, 1, "root should have one direct child (the depth-2 frame)");
    const depth2 = tree.calls?.[0];
    assert.equal(depth2?.calls?.length, 2, "depth-2 frame should own two sibling sub-calls");
  });
});

describe("normalizeParityCallTrace deep nesting", () => {
  it("indexes children by parent traceAddress without rescanning", () => {
    const traces: ParityTrace[] = [
      {
        type: "call",
        action: { callType: "call", from: "0xA", to: "0xB" },
        traceAddress: [],
        subtraces: 1,
      },
      {
        type: "call",
        action: { callType: "call", from: "0xB", to: "0xC" },
        traceAddress: [0],
        subtraces: 1,
      },
      {
        type: "call",
        action: { callType: "staticcall", from: "0xC", to: "0xD" },
        traceAddress: [0, 0],
        subtraces: 1,
      },
      {
        type: "call",
        action: { callType: "delegatecall", from: "0xD", to: "0xE" },
        traceAddress: [0, 0, 0],
        subtraces: 0,
      },
    ];
    const root = normalizeParityCallTrace(traces);
    assert.equal(root?.calls?.[0]?.calls?.[0]?.calls?.[0]?.type, "DELEGATECALL");
    assert.equal(root?.calls?.[0]?.calls?.[0]?.calls?.[0]?.to, "0xE");
  });
});

describe("fetchContractInfo proxy safety", () => {
  function makeSourcifyFetcher(
    chain: Record<string, { abi?: unknown[]; name?: string; impl?: string }>,
  ): typeof fetch {
    return (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      const match = url.match(/\/contract\/\d+\/([^?]+)/);
      const addr = match?.[1]?.toLowerCase() ?? "";
      const entry = chain[addr];
      if (!entry) {
        return new Response(JSON.stringify({}), { status: 404 });
      }
      const body = {
        compilation: entry.name ? { name: entry.name } : undefined,
        abi: entry.abi,
        proxyResolution: entry.impl ? { implementations: [{ address: entry.impl }] } : undefined,
      };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;
  }

  it("stops on a proxy cycle (A → B → A) without infinite recursion", async () => {
    const fetcher = makeSourcifyFetcher({
      "0xaaa": { name: "A", abi: [{ type: "function", name: "a" }], impl: "0xbbb" },
      "0xbbb": { name: "B", abi: [{ type: "function", name: "b" }], impl: "0xaaa" },
    });
    const info = await fetchContractInfo("0xaaa", 1, { fetcher });
    assert.ok(info);
    // The cycle back to A must be ignored — we get A's ABI merged with B's once.
    const names = (info?.abi ?? []).map((e) => (e as { name: string }).name).sort();
    assert.deepEqual(names, ["a", "b"]);
  });

  it("caps proxy depth at MAX_PROXY_DEPTH", async () => {
    const chain: Record<string, { abi: unknown[]; impl?: string }> = {};
    // 10-long proxy chain: 0x0 → 0x1 → ... → 0x9
    for (let i = 0; i < 10; i++) {
      const addr = `0x${i.toString(16).padStart(3, "0")}`;
      const next = i < 9 ? `0x${(i + 1).toString(16).padStart(3, "0")}` : undefined;
      chain[addr] = { abi: [{ type: "function", name: `f${i}` }], impl: next };
    }
    const fetcher = makeSourcifyFetcher(chain);
    const info = await fetchContractInfo("0x000", 1, { fetcher });
    assert.ok(info);
    // MAX_PROXY_DEPTH = 5 → at most 6 distinct ABIs (root + 5 proxy hops).
    assert.ok((info?.abi?.length ?? 0) <= 6, `expected <= 6 entries, got ${info?.abi?.length}`);
  });
});

describe("contract URL encoding", () => {
  it("encodes chainId, address, and Etherscan API key", async () => {
    const captured: string[] = [];
    const fetcher = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      captured.push(url);
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;
    await fetchContractInfo("0xabc&evil=1", 1, { fetcher, etherscanKey: "k&y=x" });
    assert.ok(
      captured.some((u) => u.includes(encodeURIComponent("0xabc&evil=1"))),
      `address not encoded in ${captured.join(" | ")}`,
    );
    assert.ok(
      captured.some((u) => u.includes(encodeURIComponent("k&y=x"))),
      `apikey not encoded in ${captured.join(" | ")}`,
    );
  });
});

describe("fetchContractInfoBatch concurrency", () => {
  it("caps concurrent in-flight requests", async () => {
    let inFlight = 0;
    let peak = 0;
    const fetcher = (async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 10));
      inFlight--;
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;
    const addresses = Array.from({ length: 30 }, (_, i) => `0x${i.toString(16).padStart(40, "0")}`);
    await fetchContractInfoBatch(addresses, 1, { fetcher, concurrency: 4 });
    assert.ok(peak <= 4, `peak=${peak} exceeded concurrency=4`);
    assert.ok(peak > 1, `expected some parallelism, peak=${peak}`);
  });
});
