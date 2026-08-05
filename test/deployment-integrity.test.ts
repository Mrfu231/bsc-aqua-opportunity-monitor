import { keccak256, type Address, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import type { AquaDeployment } from "../src/constants.js";
import { verifyDeploymentIntegrity } from "../src/deployment-integrity.js";
import type { RpcPool } from "../src/rpc.js";

const aqua = "0x0000000000000000000000000000000000000001" as Address;
const swapVm = "0x0000000000000000000000000000000000000002" as Address;
const aquaCode = "0x6001600055" as Hex;
const swapVmCode = "0x6002600055" as Hex;

function deployment(expectedSwapVmHash = keccak256(swapVmCode)): AquaDeployment {
  return {
    name: "canonical",
    aqua,
    swapVm,
    orderEncoding: "program-only",
    aquaCodeHash: keccak256(aquaCode),
    swapVmCodeHash: expectedSwapVmHash,
  };
}

function rpcWithCode(): RpcPool {
  return {
    requireAgreement: <T>(_method: string, params: unknown[]) => {
      const address = params[0] as Address;
      const value = (address.toLowerCase() === aqua.toLowerCase() ? aquaCode : swapVmCode) as T;
      return Promise.resolve({
        value,
        observations: [
          { endpoint: "rpc-a", ok: true, value },
          { endpoint: "rpc-b", ok: true, value },
        ],
      });
    },
  } as unknown as RpcPool;
}

describe("canonical deployment integrity", () => {
  it("accepts bytecode agreed by two RPCs with pinned hashes", async () => {
    const snapshot = await verifyDeploymentIntegrity(rpcWithCode(), deployment(), 123n);
    expect(snapshot.valid).toBe(true);
    expect(snapshot.aqua.codeSize).toBe(5);
    expect(snapshot.swapVm.codeHash).toBe(keccak256(swapVmCode));
  });

  it("rejects a contract whose runtime code hash changed", async () => {
    await expect(verifyDeploymentIntegrity(
      rpcWithCode(),
      deployment(keccak256("0x6003")),
      123n,
    )).rejects.toThrow(/code hash mismatch/u);
  });
});