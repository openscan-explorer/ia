import { createAgent } from "langchain";
import { ChatGroq } from "@langchain/groq";
import dotenvFlow from 'dotenv-flow';
import {
  getTransactionHistory,
  getGasPriceHistory,
  getAddressType,
  getTokenBalanceHistory,
  getTransactionAnalysis,
} from "@openscan/adapters-langchain";

dotenvFlow.config();

const model = new ChatGroq({
  model: "openai/gpt-oss-120b",
  apiKey: process.env.API_KEY
});

const agent = createAgent({
  model,
  tools: [
    getTransactionHistory,
    getGasPriceHistory,
    getAddressType,
    getTokenBalanceHistory,
    getTransactionAnalysis,
  ]
});


const r = await agent.invoke({
    messages: [{ role: "user", content: "Analyze Ethereum transaction 0x5c504ed432cb51138bcf09aa5e8a410dd4a1e204ef84bfed1be16dfba1b22060 — what did it do and which contracts did it touch?" }],
  });

const toolsUsed = r.messages
  .filter((m: any) => m.tool_calls?.length > 0)
  .flatMap((m: any) => m.tool_calls.map((tc: any) => tc.name));
const response = r.messages.at(-1)?.content;

console.log("\n--- Tools used ---");
console.log(toolsUsed.join(", "));
console.log("\n--- Response ---");
console.log(response);
