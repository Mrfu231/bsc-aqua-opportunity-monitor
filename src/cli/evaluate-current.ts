import { encodeFunctionData, type Hex } from "viem";
import { readStrategyState } from "../aqua.js";
import { loadConfig } from "../config.js";
import { erc20Abi } from "../contracts.js";
import { ADDRESSES, HISTORICAL_QQQB, STRATEGIES } from "../constants.js";
import { evaluateOpportunity } from "../evaluator.js";
import { stringify } from "../json.js";
import { RpcPool } from "../rpc.js";
import { buildHistoricalQqqbCall } from "../simulator.js";
import { appendJsonl } from "../store.js";

const config = loadConfig();
const rpc = new RpcPool(config.rpcUrls);
const blockNumber = await rpc.latestBlockNumber();
const [state, calldata] = await Promise.all([
  readStrategyState(rpc, ADDRESSES.targetAccount, ADDRESSES.swapVm, STRATEGIES.qqqb, ADDRESSES.qqqb, ADDRESSES.usdt),
  buildHistoricalQqqbCall(rpc, false),
]);
const simulation = await rpc.observe<Hex>("eth_call", [{ from: ADDRESSES.targetAccount, to: ADDRESSES.swapVm, data: calldata }, "latest"]);
const kycData = encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [ADDRESSES.targetAccount] });
const kyc = await rpc.observe<Hex>("eth_call", [{ to: ADDRESSES.kycNft, data: kycData }, "latest"]);
const kycSatisfied = kyc.filter((item) => item.ok && item.value !== undefined && BigInt(item.value) > 0n).length >= 2;
const opportunity = evaluateOpportunity({
  id: `qqqb-aqua-${STRATEGIES.qqqb}`,
  blockNumber,
  maker: ADDRESSES.targetAccount,
  taker: ADDRESSES.targetAccount,
  tokenIn: ADDRESSES.qqqb,
  tokenOut: ADDRESSES.usdt,
  amountIn: HISTORICAL_QQQB.receivedQqqb,
  expectedAmountOut: 0n,
  executableDepth: state.decodedRawBalanceToken0?.balance ?? 0n,
  target: ADDRESSES.swapVm,
  calldata,
  active: state.active,
  quoteSucceededOnTwoRpcs: simulation.filter((item) => item.ok).length >= 2,
  kycRequirementSatisfied: kycSatisfied,
  requiresKycNft: true,
  minNetProfitUsd: config.minNetProfitUsd,
  maxInputUsd: config.maxInputUsd,
});
await appendJsonl("data/opportunities.jsonl", { ...opportunity, state, simulation, kyc });
console.log(stringify(opportunity));
