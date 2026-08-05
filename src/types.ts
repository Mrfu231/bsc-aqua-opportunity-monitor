import type { Address, Hash, Hex } from "viem";

export interface RpcObservation<T> {
  endpoint: string;
  ok: boolean;
  value?: T;
  error?: string;
}

export interface DecodedInstruction {
  opcode: number;
  name: string;
  argumentLength: number;
  args: Hex;
  decoded?: Record<string, string | number | boolean>;
}

export interface DecodedOrder {
  maker: Address;
  receiver: Address;
  traits: bigint;
  tokenA: Address;
  tokenB: Address;
  program: Hex;
  aquaBacked: boolean;
  hasHooks: boolean;
  instructions: DecodedInstruction[];
}

export interface AccessSubject {
  address: Address;
  verified: boolean;
  balance?: bigint;
  error?: string;
}

export interface ExecutionAccessSnapshot {
  checkedAt: string;
  blockNumber: bigint;
  strategyId: string;
  strategyHash: Hash;
  requiredToken?: Address;
  direct: AccessSubject;
  resolvers: AccessSubject[];
  directExecutable: boolean;
  resolverExecutable: boolean;
  classification: "unrestricted" | "direct-and-resolver" | "direct-only" | "resolver-only" | "blocked" | "unknown";
}

export interface StrategyRecord {
  id: string;
  detectedAt: string;
  blockNumber: bigint;
  blockHash: Hash;
  transactionHash: Hash;
  logIndex: number;
  confirmations: number;
  status: "candidate" | "active" | "docked" | "removed";
  maker: Address;
  app: Address;
  strategyHash: Hash;
  strategy: Hex;
  deployment?: "legacy-bsc" | "production";
  aqua?: Address;
  initialTokens?: Address[];
  initialAmounts?: bigint[];
  monitoredSymbols?: string[];
  requiredOriginToken?: Address;
  order?: DecodedOrder;
}

export interface Opportunity {
  id: string;
  detectedAt: string;
  blockNumber: bigint;
  route: string[];
  maker: Address;
  taker: Address;
  tokenIn: Address;
  tokenOut: Address;
  amountIn: bigint;
  expectedAmountOut: bigint;
  grossProfitUsd?: number;
  gasUsd?: number;
  protocolFeeUsd?: number;
  netProfitUsd?: number;
  executableDepth: bigint;
  takerRestriction: string;
  simulation: "not-run" | "success" | "reverted" | "rpc-disagreement";
  valid: boolean;
  invalidReasons: string[];
  calldata: Hex;
  target: Address;
}

export interface SimulationRecord {
  opportunityId: string;
  timestamp: string;
  blockNumber: bigint;
  from: Address;
  to: Address;
  calldata: Hex;
  observations: RpcObservation<Hex>[];
  agreed: boolean;
  succeeded: boolean;
}
