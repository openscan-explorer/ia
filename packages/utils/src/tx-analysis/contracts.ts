import type { ContractInfo } from "./types.js";

const MAX_PROXY_DEPTH = 5;
const DEFAULT_CONCURRENCY = 6;

export interface FetchContractInfoOptions {
  /** Optional AbortSignal to cancel in-flight requests. */
  signal?: AbortSignal;
  /**
   * Etherscan V2 API key. When omitted, only Sourcify is queried.
   * Contracts that are only on Etherscan will return null without a key.
   */
  etherscanKey?: string;
  /**
   * Optional `fetch` override. Defaults to the global `fetch`. Useful for
   * injecting a custom agent, proxy, or test stub.
   */
  fetcher?: typeof fetch;
  /**
   * Maximum concurrent requests in `fetchContractInfoBatch`. Defaults to 6.
   */
  concurrency?: number;
}

function getFetcher(opts?: FetchContractInfoOptions): typeof fetch {
  return opts?.fetcher ?? fetch;
}

async function fetchEtherscanVerification(
  address: string,
  chainId: number,
  opts?: FetchContractInfoOptions,
  // biome-ignore lint/suspicious/noExplicitAny: Etherscan response shape varies
): Promise<any | null> {
  const key = opts?.etherscanKey;
  if (!key) return null;

  const fetchFn = getFetcher(opts);
  try {
    const url = `https://api.etherscan.io/v2/api?chainid=${encodeURIComponent(chainId)}&module=contract&action=getsourcecode&address=${encodeURIComponent(address)}&apikey=${encodeURIComponent(key)}`;
    const res = await fetchFn(url, { signal: opts?.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    return null;
  }
}

async function fetchSingleContract(
  address: string,
  chainId: number,
  opts: FetchContractInfoOptions | undefined,
  visited: Set<string>,
  depth: number,
): Promise<ContractInfo | null> {
  const fetchFn = getFetcher(opts);

  try {
    const res = await fetchFn(
      `https://sourcify.dev/server/v2/contract/${encodeURIComponent(chainId)}/${encodeURIComponent(address)}?fields=abi,compilation,proxyResolution`,
      { signal: opts?.signal },
    );
    if (res.ok) {
      // biome-ignore lint/suspicious/noExplicitAny: Sourcify response shape varies
      const data = (await res.json()) as any;
      const name = data?.compilation?.name;
      let abi = data?.abi;

      const implAddrRaw = data?.proxyResolution?.implementations?.[0]?.address;
      if (implAddrRaw && depth < MAX_PROXY_DEPTH) {
        const implAddr = String(implAddrRaw).toLowerCase();
        if (!visited.has(implAddr)) {
          visited.add(implAddr);
          const implInfo = await fetchSingleContract(implAddr, chainId, opts, visited, depth + 1);
          if (implInfo?.abi) {
            abi = abi ? [...abi, ...implInfo.abi] : implInfo.abi;
          }
        }
      }

      if (abi || name) {
        return { name, abi };
      }
    }
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") return null;
  }

  try {
    const json = await fetchEtherscanVerification(address, chainId, opts);
    if (
      json?.status === "1" &&
      Array.isArray(json.result) &&
      json.result[0]?.ABI &&
      json.result[0].ABI !== "Contract source code not verified"
    ) {
      const r = json.result[0];
      const abi = JSON.parse(r.ABI);
      return { name: r.ContractName || undefined, abi };
    }
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") return null;
  }

  return null;
}

/**
 * Fetch contract name + ABI for a single address.
 * Tries Sourcify first; falls back to Etherscan V2 if `etherscanKey` is provided.
 * Proxy implementations are followed up to MAX_PROXY_DEPTH with cycle detection.
 * Stateless — no in-memory cache. Callers manage their own caching if needed.
 */
export async function fetchContractInfo(
  address: string,
  chainId: number,
  opts?: FetchContractInfoOptions,
): Promise<ContractInfo | null> {
  const visited = new Set<string>([address.toLowerCase()]);
  return fetchSingleContract(address, chainId, opts, visited, 0);
}

/**
 * Fetch contract info for multiple addresses with a bounded concurrency pool.
 * Returns a map of lowercased address → ContractInfo (only addresses where
 * verification was found are included).
 */
export async function fetchContractInfoBatch(
  addresses: string[],
  chainId: number,
  opts?: FetchContractInfoOptions,
): Promise<Record<string, ContractInfo>> {
  const concurrency = Math.max(1, opts?.concurrency ?? DEFAULT_CONCURRENCY);
  const results: (ContractInfo | null)[] = new Array(addresses.length).fill(null);

  let next = 0;
  async function worker(): Promise<void> {
    while (true) {
      const i = next++;
      if (i >= addresses.length) return;
      const addr = addresses[i];
      if (!addr) continue;
      try {
        results[i] = await fetchContractInfo(addr, chainId, opts);
      } catch {
        results[i] = null;
      }
    }
  }

  const workerCount = Math.min(concurrency, addresses.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const map: Record<string, ContractInfo> = {};
  for (let i = 0; i < addresses.length; i++) {
    const addr = addresses[i]?.toLowerCase();
    if (!addr) continue;
    const info = results[i];
    if (info) map[addr] = info;
  }
  return map;
}
