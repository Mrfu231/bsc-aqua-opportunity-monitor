import { describe, expect, it, vi } from "vitest";
import { RpcPool } from "../src/rpc.js";

function response(body: unknown, ok = true): Response {
  return { ok, status: ok ? 200 : 500, statusText: ok ? "OK" : "bad", json: () => Promise.resolve(body) } as Response;
}

describe("RPC failover and cross-validation", () => {
  it("fails over to the next endpoint", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({}, false))
      .mockResolvedValueOnce(response({ jsonrpc: "2.0", id: 2, result: "0x38" }));
    const pool = new RpcPool(["https://rpc-a.invalid", "https://rpc-b.invalid"], 1000, fetcher);
    await expect(pool.request("eth_chainId")).resolves.toBe("0x38");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("rejects disagreement on critical state", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ jsonrpc: "2.0", id: 1, result: "0x1" }))
      .mockResolvedValueOnce(response({ jsonrpc: "2.0", id: 2, result: "0x2" }));
    const pool = new RpcPool(["https://rpc-a.invalid", "https://rpc-b.invalid"], 1000, fetcher);
    await expect(pool.requireAgreement("eth_blockNumber")).rejects.toThrow(/disagreement/u);
  });
});
