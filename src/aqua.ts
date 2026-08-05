import {
  decodeAbiParameters,
  decodeFunctionResult,
  encodeFunctionData,
  getAddress,
  type Address,
  type Hash,
  type Hex,
} from "viem";
import { aquaAbi, erc20Abi } from "./contracts.js";
import { ADDRESSES } from "./constants.js";
import { errorMessage } from "./json.js";
import { RpcPool } from "./rpc.js";
import type { DecodedInstruction, DecodedOrder, RpcObservation } from "./types.js";

const opcodeNames: Record<number, string> = {
  10: "jump",
  11: "jumpIfTokenIn",
  12: "jumpIfTokenOut",
  13: "deadline",
  14: "onlyTakerBalanceNonzero",
  15: "onlyTakerBalanceGte",
  16: "onlyTakerSupplyShareGte",
  17: "xycSwap",
  18: "xycConcentrateGrowLiquidity2D",
  19: "decay",
  20: "salt",
  21: "flatFeeAmountIn",
  27: "protocolFeeAmountIn",
  28: "aquaProtocolFeeAmountIn",
  29: "dynamicProtocolFeeAmountIn",
  30: "aquaDynamicProtocolFeeAmountIn",
  31: "peggedSwap",
  32: "extruction",
  33: "onlyTxOriginTokenBalanceNonZero",
};

function sliceHex(value: Hex, startBytes: number, lengthBytes?: number): Hex {
  const body = value.slice(2);
  const end = lengthBytes === undefined ? undefined : (startBytes + lengthBytes) * 2;
  return `0x${body.slice(startBytes * 2, end)}`;
}

function decodeInstruction(opcode: number, args: Hex): DecodedInstruction["decoded"] {
  if ((opcode === 27 || opcode === 28) && args.length === 2 + 48) {
    const feeParts = args.slice(2);
    const feeBps = Number.parseInt(feeParts.slice(0, 8), 16);
    return {
      feeUnitsPerBillion: feeBps,
      feePercent: feeBps / 10_000_000,
      recipient: getAddress(`0x${feeParts.slice(8)}`),
    };
  }
  if (opcode === 21 && args.length === 10) {
    const feeBps = Number.parseInt(args.slice(2), 16);
    return { feeUnitsPerBillion: feeBps, feePercent: feeBps / 10_000_000 };
  }
  if (opcode === 18 && args.length === 130) {
    const sqrtPriceMin = BigInt(sliceHex(args, 0, 32));
    const sqrtPriceMax = BigInt(sliceHex(args, 32, 32));
    const scale = 1e18;
    return {
      sqrtPriceMin: sqrtPriceMin.toString(),
      sqrtPriceMax: sqrtPriceMax.toString(),
      priceMinTokenGtPerTokenLt: (Number(sqrtPriceMin) / scale) ** 2,
      priceMaxTokenGtPerTokenLt: (Number(sqrtPriceMax) / scale) ** 2,
    };
  }
  if (opcode === 33 && args.length === 42) return { requiredBalanceToken: getAddress(args) };
  if (opcode === 20) return { salt: args };
  return undefined;
}

export function decodeProgram(program: Hex): DecodedInstruction[] {
  const instructions: DecodedInstruction[] = [];
  let cursor = 0;
  const byteLength = (program.length - 2) / 2;
  while (cursor < byteLength) {
    if (cursor + 2 > byteLength) throw new Error(`Truncated instruction header at byte ${cursor}`);
    const opcode = Number.parseInt(sliceHex(program, cursor, 1).slice(2), 16);
    const argumentLength = Number.parseInt(sliceHex(program, cursor + 1, 1).slice(2), 16);
    const end = cursor + 2 + argumentLength;
    if (end > byteLength) throw new Error(`Instruction ${opcode} exceeds program at byte ${cursor}`);
    const args = sliceHex(program, cursor + 2, argumentLength);
    const decoded = decodeInstruction(opcode, args);
    instructions.push({
      opcode,
      name: opcodeNames[opcode] ?? "unknown",
      argumentLength,
      args,
      ...(decoded === undefined ? {} : { decoded }),
    });
    cursor = end;
  }
  return instructions;
}

const orderParameter = [{
  type: "tuple",
  components: [
    { name: "maker", type: "address" },
    { name: "traits", type: "uint256" },
    { name: "data", type: "bytes" },
  ],
}] as const;

export function decodeAquaOrder(strategy: Hex): DecodedOrder {
  const [order] = decodeAbiParameters(orderParameter, strategy);
  const maker = getAddress(order.maker);
  const traits = order.traits;
  const data = order.data;
  if ((data.length - 2) / 2 < 40) throw new Error("Order data is shorter than its two token addresses");
  const tokenA = getAddress(sliceHex(data, 0, 20));
  const tokenB = getAddress(sliceHex(data, 20, 20));
  const configuredOffset = Number((traits >> 208n) & 0xffffn);
  const programOffset = configuredOffset === 0 ? 40 : configuredOffset;
  const program = sliceHex(data, programOffset);
  const receiverBits = traits & ((1n << 160n) - 1n);
  const receiver = receiverBits === 0n
    ? maker
    : getAddress(`0x${receiverBits.toString(16).padStart(40, "0")}`);
  return {
    maker,
    receiver,
    traits,
    tokenA,
    tokenB,
    program,
    aquaBacked: (traits & (1n << 254n)) !== 0n,
    hasHooks: (traits & (((1n << 4n) - 1n) << 249n)) !== 0n,
    instructions: decodeProgram(program),
  };
}

export interface StrategyState {
  blockTag: Hex | "latest";
  safeBalances: RpcObservation<Hex>[];
  rawBalanceToken0: RpcObservation<Hex>[];
  rawBalanceToken1: RpcObservation<Hex>[];
  decodedRawBalanceToken0?: { balance: bigint; tokensCount: number };
  decodedRawBalanceToken1?: { balance: bigint; tokensCount: number };
  token0AllowanceToAqua: RpcObservation<Hex>[];
  token1AllowanceToAqua: RpcObservation<Hex>[];
  active: boolean;
}

export async function readStrategyState(
  rpc: RpcPool,
  maker: Address,
  app: Address,
  strategyHash: Hash,
  token0: Address,
  token1: Address,
  blockTag: Hex | "latest" = "latest",
): Promise<StrategyState> {
  const safeData = encodeFunctionData({
    abi: aquaAbi,
    functionName: "safeBalances",
    args: [maker, app, strategyHash, token0, token1],
  });
  const raw0Data = encodeFunctionData({
    abi: aquaAbi,
    functionName: "rawBalances",
    args: [maker, app, strategyHash, token0],
  });
  const raw1Data = encodeFunctionData({
    abi: aquaAbi,
    functionName: "rawBalances",
    args: [maker, app, strategyHash, token1],
  });
  const allowance0 = encodeFunctionData({ abi: erc20Abi, functionName: "allowance", args: [maker, ADDRESSES.aqua] });
  const allowance1 = encodeFunctionData({ abi: erc20Abi, functionName: "allowance", args: [maker, ADDRESSES.aqua] });
  const [safeBalances, rawBalanceToken0, rawBalanceToken1, token0AllowanceToAqua, token1AllowanceToAqua] = await Promise.all([
    rpc.observe<Hex>("eth_call", [{ to: ADDRESSES.aqua, data: safeData }, blockTag]),
    rpc.observe<Hex>("eth_call", [{ to: ADDRESSES.aqua, data: raw0Data }, blockTag]),
    rpc.observe<Hex>("eth_call", [{ to: ADDRESSES.aqua, data: raw1Data }, blockTag]),
    rpc.observe<Hex>("eth_call", [{ to: token0, data: allowance0 }, blockTag]),
    rpc.observe<Hex>("eth_call", [{ to: token1, data: allowance1 }, blockTag]),
  ]);

  const decodeRaw = (observations: RpcObservation<Hex>[]): { balance: bigint; tokensCount: number } | undefined => {
    const successful = observations.find((item) => item.ok && item.value !== undefined);
    if (successful?.value === undefined) return undefined;
    try {
      const [balance, tokensCount] = decodeFunctionResult({ abi: aquaAbi, functionName: "rawBalances", data: successful.value });
      return { balance, tokensCount };
    } catch (error) {
      void errorMessage(error);
      return undefined;
    }
  };
  const decodedRawBalanceToken0 = decodeRaw(rawBalanceToken0);
  const decodedRawBalanceToken1 = decodeRaw(rawBalanceToken1);
  const active = safeBalances.filter((item) => item.ok).length >= 2
    && decodedRawBalanceToken0?.tokensCount !== 255
    && decodedRawBalanceToken1?.tokensCount !== 255;

  return {
    blockTag,
    safeBalances,
    rawBalanceToken0,
    rawBalanceToken1,
    ...(decodedRawBalanceToken0 === undefined ? {} : { decodedRawBalanceToken0 }),
    ...(decodedRawBalanceToken1 === undefined ? {} : { decodedRawBalanceToken1 }),
    token0AllowanceToAqua,
    token1AllowanceToAqua,
    active,
  };
}
