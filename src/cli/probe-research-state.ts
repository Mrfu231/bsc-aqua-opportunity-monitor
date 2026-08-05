import { decodeFunctionResult, encodeFunctionData, toHex, type Hex } from "viem";
import { readStrategyState } from "../aqua.js";
import { loadConfig } from "../config.js";
import { erc20Abi } from "../contracts.js";
import { ADDRESSES, BLOCKS, STRATEGIES } from "../constants.js";
import { stringify } from "../json.js";
import { RpcPool } from "../rpc.js";
import { writeJson } from "../store.js";

const config = loadConfig();
const rpc = new RpcPool(config.rpcUrls);
const beforeDock = toHex(BLOCKS.dockBoth - 1n);
const [current, historical, accountCode, qqqbCode, swapVmCode] = await Promise.all([
  readStrategyState(rpc, ADDRESSES.targetAccount, ADDRESSES.swapVm, STRATEGIES.qqqb, ADDRESSES.qqqb, ADDRESSES.usdt),
  readStrategyState(rpc, ADDRESSES.targetAccount, ADDRESSES.swapVm, STRATEGIES.qqqb, ADDRESSES.qqqb, ADDRESSES.usdt, beforeDock),
  rpc.observe<Hex>("eth_getCode", [ADDRESSES.targetAccount, "latest"]),
  rpc.observe<Hex>("eth_getCode", [ADDRESSES.qqqb, "latest"]),
  rpc.observe<Hex>("eth_getCode", [ADDRESSES.swapVm, "latest"]),
]);

const metadata = async (functionName: "name" | "symbol" | "decimals", token = ADDRESSES.qqqb): Promise<unknown> => {
  const data = encodeFunctionData({ abi: erc20Abi, functionName });
  const observations = await rpc.observe<Hex>("eth_call", [{ to: token, data }, "latest"]);
  return observations.map((item) => {
    if (!item.ok || item.value === undefined) return item;
    return { ...item, decoded: decodeFunctionResult({ abi: erc20Abi, functionName, data: item.value }) };
  });
};

const kycBalanceData = encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [ADDRESSES.targetAccount] });
const result = {
  timestamp: new Date().toISOString(),
  currentBlock: await rpc.latestBlockNumber(),
  strategyHash: STRATEGIES.qqqb,
  current,
  beforeDockBlock: BLOCKS.dockBoth - 1n,
  historical,
  code: { account: accountCode, qqqb: qqqbCode, swapVm: swapVmCode },
  qqqbMetadata: {
    name: await metadata("name"),
    symbol: await metadata("symbol"),
    decimals: await metadata("decimals"),
  },
  kycNftBalance: await rpc.observe<Hex>("eth_call", [{ to: ADDRESSES.kycNft, data: kycBalanceData }, "latest"]),
};
await writeJson("data/research-state.json", result);
console.log(stringify(result));
