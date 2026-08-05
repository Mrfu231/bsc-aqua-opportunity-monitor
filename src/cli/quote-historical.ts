import { decodeFunctionResult, encodeFunctionData, getAddress, toHex, type Hex } from "viem";
import { argument } from "../args.js";
import { loadConfig } from "../config.js";
import { deployedSwapVmAbi, erc20Abi } from "../contracts.js";
import { ADDRESSES, BLOCKS } from "../constants.js";
import { stringify } from "../json.js";
import { RpcPool } from "../rpc.js";
import { buildHistoricalQqqbCall } from "../simulator.js";
import { writeJson } from "../store.js";

const config = loadConfig();
const rpc = new RpcPool(config.rpcUrls);
const block = BigInt(argument("block") ?? (BLOCKS.dockBoth - 1n));
const from = getAddress(argument("from") ?? ADDRESSES.targetAccount);
const blockTag = toHex(block);
const calldata = await buildHistoricalQqqbCall(rpc, true);
const quoteObservations = await rpc.observe<Hex>("eth_call", [{ from, to: ADDRESSES.swapVm, data: calldata }, blockTag]);
const decodedQuotes = quoteObservations.map((item) => {
  if (!item.ok || item.value === undefined) return item;
  const [amountIn, amountOut, strategyHash] = decodeFunctionResult({ abi: deployedSwapVmAbi, functionName: "quote", data: item.value });
  return { ...item, decoded: { amountIn, amountOut, strategyHash } };
});
const kycCall = encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [from] });
const result = {
  timestamp: new Date().toISOString(), historicalBlock: block, from, to: ADDRESSES.swapVm, calldata,
  quoteObservations: decodedQuotes,
  kycNftBalanceObservations: await rpc.observe<Hex>("eth_call", [{ to: ADDRESSES.kycNft, data: kycCall }, blockTag]),
  caveat: "A successful quote is a static calculation, not proof that swap transfer/allowance paths can execute.",
};
await writeJson(`data/historical-quote-${from.toLowerCase()}.json`, result);
console.log(stringify(result));
