import {
  decodeAbiParameters,
  encodeFunctionData,
  getAddress,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { deployedSwapVmAbi } from "./contracts.js";
import { ADDRESSES, HISTORICAL_QQQB, STRATEGIES, TX } from "./constants.js";
import { RpcPool, type RpcReceipt } from "./rpc.js";
import { appendJsonl } from "./store.js";
import type { SimulationRecord } from "./types.js";

const rawOrderParameter = [{
  type: "tuple",
  components: [
    { name: "maker", type: "address" },
    { name: "traits", type: "uint256" },
    { name: "data", type: "bytes" },
  ],
}] as const;

function extractQqqbStrategy(receipt: RpcReceipt): Hex {
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== ADDRESSES.aqua.toLowerCase()) continue;
    try {
      const [maker, app, hash, strategy] = decodeAbiParameters([
        { type: "address" }, { type: "address" }, { type: "bytes32" }, { type: "bytes" },
      ], log.data);
      if (
        maker.toLowerCase() === ADDRESSES.targetAccount.toLowerCase()
        && app.toLowerCase() === ADDRESSES.swapVm.toLowerCase()
        && hash.toLowerCase() === STRATEGIES.qqqb.toLowerCase()
      ) return strategy;
    } catch {
      // Non-Shipped Aqua events have a different data layout.
    }
  }
  throw new Error(`QQQB Shipped event not found in ${TX.qqqbShip}`);
}

export async function buildHistoricalQqqbCall(rpc: RpcPool, useQuote = false): Promise<Hex> {
  const receipt = await rpc.request<RpcReceipt | null>("eth_getTransactionReceipt", [TX.qqqbShip]);
  if (receipt === null) throw new Error(`Receipt not found: ${TX.qqqbShip}`);
  const strategy = extractQqqbStrategy(receipt);
  const [order] = decodeAbiParameters(rawOrderParameter, strategy);
  const takerTraitsAndData = "0x00000000000000000000000000000000000000000041" as Hex;
  return encodeFunctionData({
    abi: deployedSwapVmAbi,
    functionName: useQuote ? "quote" : "swap",
    args: [order, ADDRESSES.qqqb, ADDRESSES.usdt, HISTORICAL_QQQB.receivedQqqb, takerTraitsAndData],
  });
}

export async function simulateHistoricalQqqb(
  rpc: RpcPool,
  from: Address,
  opportunityId = "historical-qqqb-self-liquidity",
  block: bigint | "latest" = "latest",
): Promise<SimulationRecord> {
  const calldata = await buildHistoricalQqqbCall(rpc, false);
  const blockTag = block === "latest" ? "latest" : toHex(block);
  const observations = await rpc.observe<Hex>("eth_call", [{ from: getAddress(from), to: ADDRESSES.swapVm, data: calldata }, blockTag]);
  const succeeded = observations.filter((item) => item.ok).length >= 2;
  const statuses = new Set(observations.map((item) => item.ok));
  const record: SimulationRecord = {
    opportunityId,
    timestamp: new Date().toISOString(),
    blockNumber: block === "latest" ? await rpc.latestBlockNumber() : block,
    from: getAddress(from),
    to: ADDRESSES.swapVm,
    calldata,
    observations,
    agreed: statuses.size === 1,
    succeeded,
  };
  await appendJsonl("data/simulations.jsonl", record);
  return record;
}
