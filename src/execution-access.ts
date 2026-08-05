import {
  decodeFunctionResult,
  encodeFunctionData,
  getAddress,
  isAddress,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { erc20Abi } from "./contracts.js";
import { errorMessage } from "./json.js";
import type { RpcPool } from "./rpc.js";
import type { AccessSubject, DecodedOrder, ExecutionAccessSnapshot, StrategyRecord } from "./types.js";

type AccessStrategy = Pick<StrategyRecord, "id" | "strategyHash" | "order">;

interface GateAccess {
  direct: AccessSubject;
  resolvers: AccessSubject[];
  directExecutable: boolean;
  resolverExecutable: boolean;
  classification: ExecutionAccessSnapshot["classification"];
}

export function requiredOriginToken(order: DecodedOrder): Address | undefined {
  for (const instruction of order.instructions) {
    const value = instruction.decoded?.requiredBalanceToken;
    if (instruction.opcode === 33 && typeof value === "string" && isAddress(value)) return getAddress(value);
  }
  return undefined;
}

async function readAccessSubject(
  rpc: RpcPool,
  token: Address,
  subject: Address,
  blockNumber: bigint,
): Promise<AccessSubject> {
  const data = encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [subject] });
  try {
    const { value } = await rpc.requireAgreement<Hex>("eth_call", [{ to: token, data }, toHex(blockNumber)]);
    const balance = decodeFunctionResult({ abi: erc20Abi, functionName: "balanceOf", data: value });
    return { address: subject, verified: true, balance };
  } catch (error) {
    return { address: subject, verified: false, error: errorMessage(error) };
  }
}

export class ExecutionAccessProbe {
  private readonly gateCache = new Map<string, Promise<GateAccess>>();

  public constructor(
    private readonly rpc: RpcPool,
    private readonly directOrigin: Address,
    private readonly resolvers: Address[],
    private readonly blockNumber: bigint,
  ) {}

  private async probeGate(requiredToken: Address): Promise<GateAccess> {
    const [direct, ...resolverSubjects] = await Promise.all([
      readAccessSubject(this.rpc, requiredToken, this.directOrigin, this.blockNumber),
      ...this.resolvers.map(async (resolver) => await readAccessSubject(this.rpc, requiredToken, resolver, this.blockNumber)),
    ]);
    if (direct === undefined) throw new Error("Direct-origin access probe did not return a result");
    const directExecutable = direct.verified && (direct.balance ?? 0n) > 0n;
    const resolverExecutable = resolverSubjects.some((subject) => subject.verified && (subject.balance ?? 0n) > 0n);
    const allVerified = [direct, ...resolverSubjects].every((subject) => subject.verified);
    const classification = directExecutable && resolverExecutable
      ? "direct-and-resolver"
      : directExecutable
        ? "direct-only"
        : resolverExecutable
          ? "resolver-only"
          : allVerified
            ? "blocked"
            : "unknown";
    return { direct, resolvers: resolverSubjects, directExecutable, resolverExecutable, classification };
  }

  public async assess(strategy: AccessStrategy): Promise<ExecutionAccessSnapshot> {
    const requiredToken = strategy.order === undefined ? undefined : requiredOriginToken(strategy.order);
    if (requiredToken === undefined) {
      return {
        checkedAt: new Date().toISOString(),
        blockNumber: this.blockNumber,
        strategyId: strategy.id,
        strategyHash: strategy.strategyHash,
        direct: { address: this.directOrigin, verified: true },
        resolvers: this.resolvers.map((address) => ({ address, verified: true })),
        directExecutable: true,
        resolverExecutable: this.resolvers.length > 0,
        classification: "unrestricted",
      };
    }

    const cacheKey = requiredToken.toLowerCase();
    let gateAccess = this.gateCache.get(cacheKey);
    if (gateAccess === undefined) {
      gateAccess = this.probeGate(requiredToken);
      this.gateCache.set(cacheKey, gateAccess);
    }
    const access = await gateAccess;
    return {
      checkedAt: new Date().toISOString(),
      blockNumber: this.blockNumber,
      strategyId: strategy.id,
      strategyHash: strategy.strategyHash,
      requiredToken,
      ...access,
    };
  }
}

export async function assessExecutionAccess(
  rpc: RpcPool,
  strategy: AccessStrategy,
  directOrigin: Address,
  resolvers: Address[],
  blockNumber: bigint,
): Promise<ExecutionAccessSnapshot> {
  return await new ExecutionAccessProbe(rpc, directOrigin, resolvers, blockNumber).assess(strategy);
}