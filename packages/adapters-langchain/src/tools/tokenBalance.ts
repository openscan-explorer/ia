import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { TokenBalanceHistoryAlgorithm } from "@openscan/algorithms";
import { validateAddress } from "@openscan/utils";
import { resolveRpcUrls } from "../rpc.js";
import { injectVerificationLinks } from "../verify.js";

export const getTokenBalanceHistory = tool(
  async ({ address, tokenAddress, chainId, rpcUrls, alchemyKey }) => {
    const addrInfo = validateAddress(address);
    if (!addrInfo.isValid) {
      return `Invalid address: ${address}`;
    }

    const resolvedRpcUrls = rpcUrls ?? resolveRpcUrls({ chainId, alchemyKey });
    const algo = new TokenBalanceHistoryAlgorithm();
    const result = await algo.execute({
      address,
      tokenAddress,
      chainId,
      rpcUrls: resolvedRpcUrls,
    });

    if (!result.success) {
      return `Error: ${result.error?.message ?? "Unknown error"}`;
    }
    return JSON.stringify(injectVerificationLinks(result.data, { chainId, address }), null, 2);
  },
  {
    name: "get_token_balance_history",
    description: "Track ERC-20 token balance changes for an address via Transfer event logs",
    schema: z.object({
      address: z
        .string()
        .describe(
          "42-char 0x-prefixed holder address to track (e.g. 0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045)",
        ),
      tokenAddress: z
        .string()
        .describe(
          "42-char 0x-prefixed ERC-20 token contract address (e.g. 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48 for USDC)",
        ),
      chainId: z.number().describe("EVM chain ID"),
      rpcUrls: z
        .array(z.string())
        .optional()
        .describe("RPC endpoint URLs (auto-resolved from public RPCs if omitted)"),
      alchemyKey: z.string().optional().describe("Alchemy API key for premium RPC access"),
    }),
  },
);
