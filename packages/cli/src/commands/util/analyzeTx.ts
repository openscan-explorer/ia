import { analyzeTx } from "@openscan/utils";
import type { CommandDefinition, CommandHandler } from "../../types.js";

const handler: CommandHandler = async (args, ctx) => {
  const txHash = args.txHash as string;

  if (!txHash || !txHash.startsWith("0x")) {
    return {
      exitCode: 1,
      error: { code: "INVALID_INPUT", message: "txHash must be a hex string starting with 0x" },
    };
  }

  if (ctx.rpcUrls.length === 0) {
    return {
      exitCode: 1,
      error: { code: "NO_RPC", message: "At least one RPC URL is required" },
    };
  }

  const etherscanKey =
    (args["etherscan-key"] as string | undefined) ?? process.env.ETHERSCAN_API_KEY;

  const analysis = await analyzeTx({
    txHash,
    chainId: Number(ctx.chainId),
    rpcUrls: ctx.rpcUrls,
    include: {
      callTree: !args["skip-call-tree"],
      prestate: Boolean(args["include-prestate"]),
      rawTrace: Boolean(args["include-raw-trace"]),
      contracts: !args["skip-contracts"],
    },
    etherscanKey,
  });

  return { exitCode: 0, data: analysis };
};

export const analyzeTxCommand: CommandDefinition = {
  name: "analyze-tx",
  description: "Analyze a transaction: call tree, prestate diff, raw trace, contracts",
  args: [
    { name: "txHash", description: "Transaction hash (0x...)", required: true, type: "string" },
  ],
  flags: [
    {
      name: "include-prestate",
      description: "Include prestate diff",
      type: "boolean",
      default: false,
    },
    {
      name: "include-raw-trace",
      description: "Include raw structLogs trace",
      type: "boolean",
      default: false,
    },
    {
      name: "skip-call-tree",
      description: "Skip call tree fetch",
      type: "boolean",
      default: false,
    },
    {
      name: "skip-contracts",
      description: "Skip contract metadata enrichment",
      type: "boolean",
      default: false,
    },
    {
      name: "etherscan-key",
      description: "Etherscan API key (or ETHERSCAN_API_KEY env var)",
      type: "string",
    },
  ],
  handler,
};

export { handler as analyzeTxHandler };
