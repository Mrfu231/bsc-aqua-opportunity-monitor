import { RpcPool } from "./rpc.js";

// Public BSC endpoints usually prune historical state even though they retain
// transactions and receipts. Analysis keeps the historical artifacts exact,
// but labels contract bytecode/storage as a latest-state fallback when the
// historical state trie is unavailable.
export class ArchiveAwareRpcPool extends RpcPool {
  public override async request<T>(method: string, params: unknown[] = []): Promise<T> {
    try {
      return await super.request<T>(method, params);
    } catch (error) {
      if ((method === "eth_getCode" || method === "eth_getStorageAt") && params.at(-1) !== "latest") {
        const latestParams = [...params.slice(0, -1), "latest"];
        return await super.request<T>(method, latestParams);
      }
      throw error;
    }
  }
}
