import { encodeAbiParameters, getAddress, type Address, type Hex } from "viem";
import { describe, expect, it, vi } from "vitest";
import { ADDRESSES, DEFAULT_RESOLVERS } from "../src/constants.js";
import { assessExecutionAccess, requiredOriginToken } from "../src/execution-access.js";
import type { RpcPool } from "../src/rpc.js";
import type { DecodedOrder, StrategyRecord } from "../src/types.js";

function orderWithGate(): DecodedOrder {
  return {
    maker: ADDRESSES.targetAccount,
    receiver: ADDRESSES.targetAccount,
    traits: 0n,
    tokenA: ADDRESSES.qqqb,
    tokenB: ADDRESSES.usdt,
    program: "0x" as Hex,
    aquaBacked: true,
    hasHooks: false,
    instructions: [{
      opcode: 33,
      name: "onlyTxOriginTokenBalanceNonZero",
      argumentLength: 20,
      args: ADDRESSES.kycNft,
      decoded: { requiredBalanceToken: ADDRESSES.kycNft },
    }],
  };
}

function strategy(order: DecodedOrder): Pick<StrategyRecord, "id" | "strategyHash" | "order"> {
  return {
    id: "strategy-1",
    strategyHash: "0x1111111111111111111111111111111111111111111111111111111111111111",
    order,
  };
}

describe("origin access classification", () => {
  it("extracts opcode 33's required token", () => {
    expect(requiredOriginToken(orderWithGate())?.toLowerCase()).toBe(ADDRESSES.kycNft);
  });

  it("classifies a wallet without the token as resolver-only when a verified resolver holds it", async () => {
    const resolver = getAddress(DEFAULT_RESOLVERS[0]);
    const balances = new Map<string, bigint>([
      [ADDRESSES.targetAccount.toLowerCase(), 0n],
      [resolver.toLowerCase(), 1n],
    ]);
    const requireAgreement = vi.fn((_method: string, params: unknown[]) => {
      const call = params[0] as { data: Hex };
      const subject = `0x${call.data.slice(-40)}`.toLowerCase();
      return Promise.resolve({
        value: encodeAbiParameters([{ type: "uint256" }], [balances.get(subject) ?? 0n]),
        observations: [],
      });
    });
    const rpc = { requireAgreement } as unknown as RpcPool;
    const snapshot = await assessExecutionAccess(
      rpc,
      strategy(orderWithGate()),
      ADDRESSES.targetAccount,
      [resolver] as Address[],
      123n,
    );

    expect(snapshot.directExecutable).toBe(false);
    expect(snapshot.resolverExecutable).toBe(true);
    expect(snapshot.classification).toBe("resolver-only");
    expect(snapshot.direct.balance).toBe(0n);
    expect(snapshot.resolvers[0]?.balance).toBe(1n);
    expect(requireAgreement).toHaveBeenCalledTimes(2);
  });
});