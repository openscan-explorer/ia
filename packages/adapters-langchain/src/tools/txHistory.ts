import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { TransactionHistoryAlgorithm } from "@openscan/algorithms";
import { validateAddress } from "@openscan/utils";
import { resolveRpcUrls } from "../rpc.js";
import { injectVerificationLinks } from "../verify.js";

export const getTransactionHistory = tool(
  async ({ address, chainId, rpcUrls, alchemyKey, pageSize }) => {
    const addrInfo = validateAddress(address);
    if (!addrInfo.isValid) {
      return `Invalid address: ${address}`;
    }

    const resolvedRpcUrls = rpcUrls ?? resolveRpcUrls({ chainId, alchemyKey });
    const algo = new TransactionHistoryAlgorithm();
    const result = await algo.execute({
      address,
      chainId,
      rpcUrls: resolvedRpcUrls,
      pagination: { pageSize },
    });

    if (!result.success) {
      return `Error: ${result.error?.message ?? "Unknown error"}`;
    }
    return JSON.stringify(injectVerificationLinks(result.data, { chainId, address }), null, 2);
  },
  {
    name: "get_transaction_history",
    description:
      "List recent on-chain transactions touching a wallet/contract address by scanning Transfer event logs, returning a paginated array of transfer events. Use when the user asks for a wallet's activity, recent sends/receives, or to enumerate transfers involving an address. Do NOT use to analyze a single transaction — use get_transaction_analysis for that (tx hash → call tree / contracts / state diff).",
    schema: z.object({
      address: z
        .string()
        .describe(
          "42-char 0x-prefixed hex address to look up (e.g. 0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045)",
        ),
      chainId: z.number().describe("EVM chain ID (1=Ethereum, 137=Polygon, etc.)"),
      rpcUrls: z
        .array(z.string())
        .optional()
        .describe("RPC endpoint URLs (auto-resolved from public RPCs if omitted)"),
      alchemyKey: z.string().optional().describe("Alchemy API key for premium RPC access"),
      pageSize: z.number().optional().default(50).describe("Max results per page"),
    }),
  },
);
