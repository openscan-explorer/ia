import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { analyzeTx } from "@openscan/utils";
import { resolveRpcUrls } from "../rpc.js";
import { injectVerificationLinks } from "../verify.js";

export const getTransactionAnalysis = tool(
  async ({
    txHash,
    chainId,
    rpcUrls,
    alchemyKey,
    includePrestate,
    includeRawTrace,
    skipCallTree,
    skipContracts,
    etherscanKey,
  }) => {
    if (!txHash?.startsWith("0x")) {
      return `Invalid txHash: must be a 0x-prefixed hex string`;
    }

    const resolvedRpcUrls = rpcUrls ?? resolveRpcUrls({ chainId, alchemyKey });
    const analysis = await analyzeTx({
      txHash,
      chainId,
      rpcUrls: resolvedRpcUrls,
      include: {
        callTree: !skipCallTree,
        prestate: Boolean(includePrestate),
        rawTrace: Boolean(includeRawTrace),
        contracts: !skipContracts,
      },
      etherscanKey: etherscanKey ?? process.env.ETHERSCAN_API_KEY,
    });

    return JSON.stringify(injectVerificationLinks(analysis, { chainId, txHash }), null, 2);
  },
  {
    name: "get_transaction_analysis",
    description: [
      "Analyze a single confirmed EVM transaction: returns its decoded call tree (nested internal calls with from/to/value/gasUsed/revertReason), a list of all addresses touched, per-address contract metadata (name + ABI from Sourcify/Etherscan), and optionally the prestate/poststate storage diff and raw opcode trace.",
      "Use this when the user asks what a transaction did, why it reverted, which contracts it called, what state it changed, or to decode opaque calldata on a specific tx hash.",
      "Do NOT use this to list a wallet's transactions (use get_transaction_history) or for pending/unconfirmed txs. Requires a trace-enabled RPC (debug_traceTransaction); public RPCs often lack this — pass alchemyKey or explicit rpcUrls for reliability.",
    ].join(" "),
    schema: z.object({
      txHash: z
        .string()
        .describe(
          "The 66-char transaction hash, 0x-prefixed (e.g. 0x5c504ed432cb51138bcf09aa5e8a410dd4a1e204ef84bfed1be16dfba1b22060). Must be a confirmed transaction.",
        ),
      chainId: z
        .number()
        .describe(
          "EVM chain ID (1=Ethereum mainnet, 137=Polygon, 8453=Base, 42161=Arbitrum, 10=Optimism)",
        ),
      rpcUrls: z
        .array(z.string())
        .optional()
        .describe(
          "Trace-enabled RPC endpoints. Omit to auto-resolve from public RPCs (may lack debug_traceTransaction).",
        ),
      alchemyKey: z
        .string()
        .optional()
        .describe(
          "Alchemy API key — strongly recommended since public RPCs often don't support debug_traceTransaction.",
        ),
      includePrestate: z
        .boolean()
        .optional()
        .default(false)
        .describe(
          "Include pre/post state storage diff. Expensive — only set true when the user asks about state changes.",
        ),
      includeRawTrace: z
        .boolean()
        .optional()
        .default(false)
        .describe(
          "Include raw opcode-level structLogs. Very large output — only set true when debugging opcode-level behavior.",
        ),
      skipCallTree: z
        .boolean()
        .optional()
        .default(false)
        .describe("Skip the call tree. Leave false unless you only need contracts/addresses."),
      skipContracts: z
        .boolean()
        .optional()
        .default(false)
        .describe(
          "Skip contract metadata enrichment (names + ABIs). Leave false unless minimizing latency.",
        ),
      etherscanKey: z
        .string()
        .optional()
        .describe(
          "Etherscan API key for contract verification fallback (defaults to ETHERSCAN_API_KEY env var).",
        ),
    }),
  },
);
