import type { Address, Hash, Hex } from "viem";
import { errorMessage } from "./json.js";
import type { RpcObservation } from "./types.js";

interface JsonRpcResponse<T> {
  id: number;
  jsonrpc: "2.0";
  result?: T;
  error?: { code: number; message: string; data?: unknown };
}

export interface RpcLog {
  address: Address;
  topics: [Hex, ...Hex[]];
  data: Hex;
  blockNumber: Hex;
  transactionHash: Hash;
  transactionIndex: Hex;
  blockHash: Hash;
  logIndex: Hex;
  removed: boolean;
}

export interface RpcTransaction {
  hash: Hash;
  blockHash: Hash;
  blockNumber: Hex;
  from: Address;
  to: Address | null;
  input: Hex;
  value: Hex;
  gas: Hex;
  gasPrice?: Hex;
  nonce: Hex;
  type: Hex;
}

export interface RpcReceipt {
  transactionHash: Hash;
  blockHash: Hash;
  blockNumber: Hex;
  from: Address;
  to: Address | null;
  status: Hex;
  gasUsed: Hex;
  effectiveGasPrice: Hex;
  logs: RpcLog[];
}

export class RpcPool {
  private id = 0;

  public constructor(
    public readonly endpoints: string[],
    private readonly requestTimeoutMs = 12_000,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    if (endpoints.length === 0) throw new Error("At least one RPC endpoint is required");
  }

  public async requestAt<T>(endpoint: string, method: string, params: unknown[] = []): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.requestTimeoutMs);
    try {
      const response = await this.fetcher(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++this.id, method, params }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
      const payload = await response.json() as JsonRpcResponse<T>;
      if (payload.error !== undefined) {
        const suffix = payload.error.data === undefined ? "" : ` data=${JSON.stringify(payload.error.data)}`;
        throw new Error(`RPC ${payload.error.code}: ${payload.error.message}${suffix}`);
      }
      if (!("result" in payload)) throw new Error("RPC response has no result");
      return payload.result;
    } finally {
      clearTimeout(timeout);
    }
  }

  public async request<T>(method: string, params: unknown[] = []): Promise<T> {
    const errors: string[] = [];
    for (const endpoint of this.endpoints) {
      try {
        return await this.requestAt<T>(endpoint, method, params);
      } catch (error) {
        errors.push(`${endpoint}: ${errorMessage(error)}`);
      }
    }
    throw new Error(`All RPC endpoints failed for ${method}: ${errors.join(" | ")}`);
  }

  public async observe<T>(method: string, params: unknown[] = []): Promise<RpcObservation<T>[]> {
    return await Promise.all(this.endpoints.map(async (endpoint) => {
      try {
        return { endpoint, ok: true, value: await this.requestAt<T>(endpoint, method, params) };
      } catch (error) {
        return { endpoint, ok: false, error: errorMessage(error) };
      }
    }));
  }

  public async requireAgreement<T>(method: string, params: unknown[] = []): Promise<{ value: T; observations: RpcObservation<T>[] }> {
    const observations = await this.observe<T>(method, params);
    const successful = observations.filter((item): item is RpcObservation<T> & { value: T } => item.ok && item.value !== undefined);
    if (successful.length < 2) throw new Error(`Critical state lacks two successful RPC observations for ${method}`);
    const canonical = JSON.stringify(successful[0]?.value);
    if (successful.some((item) => JSON.stringify(item.value) !== canonical)) {
      throw new Error(`RPC disagreement for ${method}`);
    }
    return { value: successful[0]!.value, observations };
  }

  public async latestBlockNumber(): Promise<bigint> {
    return BigInt(await this.request<Hex>("eth_blockNumber"));
  }
}
