#!/usr/bin/env node
import { defineCommand, runMain } from "citty";
import { CommandRegistry } from "./registry.js";
import { txHistoryCommand } from "./commands/algo/txHistory.js";
import { gasPriceCommand } from "./commands/algo/gasPrice.js";
import { tokenBalanceCommand } from "./commands/algo/tokenBalance.js";
import { addressTypeCommand } from "./commands/util/addressType.js";
import { decodeInputCommand } from "./commands/util/decodeInput.js";
import { balanceCommand } from "./commands/util/balance.js";
import { analyzeTxCommand } from "./commands/util/analyzeTx.js";
import { formatOutput } from "./output/formatters.js";
import { resolveRpcUrls } from "./rpc/resolve.js";
import { buildVerificationLinks } from "@openscan/utils";
import type { CommandContext, OutputFormat } from "./types.js";

// Initialize command registry
const registry = new CommandRegistry();
registry.register(txHistoryCommand);
registry.register(gasPriceCommand);
registry.register(tokenBalanceCommand);
registry.register(addressTypeCommand);
registry.register(decodeInputCommand);
registry.register(balanceCommand);
registry.register(analyzeTxCommand);

const main = defineCommand({
  meta: {
    name: "openscan",
    version: "0.1.0",
    description: "OpenScan CLI - On-chain blockchain analysis tools",
  },
  args: {
    command: {
      type: "positional",
      description: "Command to execute (e.g., tx-history, balance)",
      required: true,
    },
    args: {
      type: "positional",
      description: "Command arguments",
      required: false,
    },
    chain: {
      type: "string",
      description: "Chain ID (default: 1)",
      default: "1",
    },
    rpc: {
      type: "string",
      description: "RPC URL(s), comma-separated (auto-resolved from public RPCs if omitted)",
    },
    "alchemy-key": {
      type: "string",
      description: "Alchemy API key (or set ALCHEMY_API_KEY env var)",
    },
    output: {
      type: "string",
      description: "Output format: json, table, stream",
      default: "json",
    },
    strategy: {
      type: "string",
      description: "RPC strategy: fallback, parallel, race",
      default: "fallback",
    },
    verbose: {
      type: "boolean",
      description: "Verbose output",
      default: false,
    },
    // Command-specific flags
    "from-block": { type: "string", description: "Start block" },
    "to-block": { type: "string", description: "End block" },
    "page-size": { type: "string", description: "Results per page" },
    "token-address": { type: "string", alias: "t", description: "Token contract address" },
    abi: { type: "string", description: "Path to ABI JSON file" },
    granularity: { type: "string", description: "Data granularity" },
    "include-prestate": {
      type: "boolean",
      description: "Include prestate diff (analyze-tx)",
      default: false,
    },
    "include-raw-trace": {
      type: "boolean",
      description: "Include raw structLogs trace (analyze-tx)",
      default: false,
    },
    "skip-call-tree": {
      type: "boolean",
      description: "Skip call tree fetch (analyze-tx)",
      default: false,
    },
    "skip-contracts": {
      type: "boolean",
      description: "Skip contract metadata enrichment (analyze-tx)",
      default: false,
    },
    "etherscan-key": {
      type: "string",
      description: "Etherscan API key (or ETHERSCAN_API_KEY env var)",
    },
  },
  async run({ args }) {
    const commandName = args.command;
    const command = registry.get(commandName);

    if (!command) {
      console.error(`Unknown command: ${commandName}`);
      console.error(`\nAvailable commands:`);
      for (const cmd of registry.list()) {
        console.error(`  ${cmd.name.padEnd(25)} ${cmd.description}`);
      }
      process.exit(1);
    }

    const chainId = Number.isNaN(Number(args.chain)) ? args.chain : Number(args.chain);
    const alchemyKey = args["alchemy-key"] || process.env.ALCHEMY_API_KEY;

    let rpcUrls: string[];
    try {
      rpcUrls = resolveRpcUrls({ chainId, rpcFlag: args.rpc, alchemyKey });
    } catch (err) {
      console.error(`Error: ${(err as Error).message}`);
      process.exit(1);
    }

    const ctx: CommandContext = {
      chainId,
      rpcUrls,
      outputFormat: args.output as OutputFormat,
      strategyType: args.strategy as "fallback" | "parallel" | "race",
      verbose: args.verbose,
    };

    // Build command args from positional args and flags
    const commandArgs: Record<string, unknown> = {};

    // First positional arg after command name
    if (args.args) {
      const firstArg = command.args[0];
      if (firstArg) {
        commandArgs[firstArg.name] = args.args;
      }
    }

    // Copy relevant flags
    if (args["from-block"]) commandArgs["from-block"] = args["from-block"];
    if (args["to-block"]) commandArgs["to-block"] = args["to-block"];
    if (args["page-size"]) commandArgs["page-size"] = Number(args["page-size"]);
    if (args["token-address"]) commandArgs["token-address"] = args["token-address"];
    if (args.abi) commandArgs.abi = args.abi;
    if (args.granularity) commandArgs.granularity = args.granularity;
    if (args["include-prestate"]) commandArgs["include-prestate"] = args["include-prestate"];
    if (args["include-raw-trace"]) commandArgs["include-raw-trace"] = args["include-raw-trace"];
    if (args["skip-call-tree"]) commandArgs["skip-call-tree"] = args["skip-call-tree"];
    if (args["skip-contracts"]) commandArgs["skip-contracts"] = args["skip-contracts"];
    if (args["etherscan-key"]) commandArgs["etherscan-key"] = args["etherscan-key"];

    // For commands that take data as first arg
    if (commandName === "decode-input" && args.args) {
      commandArgs.data = args.args;
    }

    const result = await registry.execute(commandName, commandArgs, ctx);

    if (result.data && typeof result.data === "object") {
      const data = result.data as Record<string, unknown>;
      const address = (commandArgs.address ?? data.address) as string | undefined;
      const txHash = (commandArgs.txHash ?? data.txHash) as string | undefined;
      const links = buildVerificationLinks({ chainId: ctx.chainId, address, txHash });
      if (links.length > 0) {
        data.verificationLinks = links;
      }
    }

    const output = formatOutput(result, ctx.outputFormat);

    if (output) {
      console.log(output);
    }

    process.exit(result.exitCode);
  },
});

runMain(main);
