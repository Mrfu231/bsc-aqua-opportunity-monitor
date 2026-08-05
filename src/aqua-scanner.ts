import { decodeAbiParameters, getAddress, keccak256, toEventSelector, toHex, type Address, type Hash, type Hex } from "viem";
import { dockedEvent, pulledEvent, pushedEvent, shippedEvent } from "./contracts.js";
import { ANCHOR_TOKENS, AQUA_DEPLOYMENTS, TARGET_TOKENS, type AquaDeployment } from "./constants.js";
import { decodeDeployedOrder } from "./deployed-order.js";
import { requiredOriginToken } from "./execution-access.js";
import { errorMessage } from "./json.js";
import { RpcPool, type RpcLog } from "./rpc.js";
import { appendJsonl, readJson, readJsonl, writeJson } from "./store.js";
import type { DecodedOrder, StrategyRecord } from "./types.js";

export interface ScanCheckpoint {
  blockNumber: string;
  blockHash: Hash;
}

interface RpcBlockHeader {
  number: Hex;
  hash: Hash;
  timestamp: Hex;
}

interface PendingShip {
  log: RpcLog;
  deployment: AquaDeployment;
  maker: Address;
  app: Address;
  strategyHash: Hash;
  strategy: Hex;
  order: DecodedOrder;
  tokens: Address[];
  amounts: bigint[];
}

const eventTopics = {
  shipped: toEventSelector(shippedEvent),
  docked: toEventSelector(dockedEvent),
  pulled: toEventSelector(pulledEvent),
  pushed: toEventSelector(pushedEvent),
};

const targetAddresses = new Set(TARGET_TOKENS.map((token) => token.address.toLowerCase()));
const monitoredTokens = new Map(
  [...TARGET_TOKENS, ...ANCHOR_TOKENS].map((token) => [token.address.toLowerCase(), token.symbol]),
);

export function isMonitoredPair(tokens: Address[]): boolean {
  const normalized = [...new Set(tokens.map((token) => token.toLowerCase()))];
  return normalized.length >= 2
    && normalized.every((token) => monitoredTokens.has(token))
    && normalized.some((token) => targetAddresses.has(token));
}

export function monitoredSymbols(tokens: Address[]): string[] {
  const symbols: string[] = [];
  for (const token of tokens) {
    const symbol = monitoredTokens.get(token.toLowerCase());
    if (symbol !== undefined && !symbols.includes(symbol)) symbols.push(symbol);
  }
  return symbols;
}

function lifecycleKey(aqua: Address, strategyHash: Hash): string {
  return `${aqua.toLowerCase()}:${strategyHash.toLowerCase()}`;
}

function matchingDeployment(deployments: readonly AquaDeployment[], aqua: Address, app: Address): AquaDeployment | undefined {
  return deployments.find((deployment) => deployment.aqua.toLowerCase() === aqua.toLowerCase()
    && deployment.swapVm.toLowerCase() === app.toLowerCase());
}

function decodeOrder(strategy: Hex): DecodedOrder {
  return decodeDeployedOrder(strategy);
}

async function blockHeader(rpc: RpcPool, block: bigint): Promise<RpcBlockHeader> {
  const header = await rpc.request<RpcBlockHeader | null>("eth_getBlockByNumber", [toHex(block), false]);
  if (header === null) throw new Error(`Block ${block} not found`);
  return header;
}

function decodeBalanceEvent(log: RpcLog): [Hash, Address, bigint] {
  const [, , strategyHash, token, amount] = decodeAbiParameters([
    { type: "address" }, { type: "address" }, { type: "bytes32" }, { type: "address" }, { type: "uint256" },
  ], log.data);
  return [strategyHash, getAddress(token), amount];
}

export class AquaScanner {
  public constructor(
    private readonly rpc: RpcPool,
    private readonly recordsPath = "data/strategies.jsonl",
    private readonly checkpointPath = "data/checkpoint.json",
    private readonly deployments: readonly AquaDeployment[] = AQUA_DEPLOYMENTS,
  ) {
    if (deployments.length === 0) throw new Error("At least one Aqua deployment is required");
  }

  public async scanRange(fromBlock: bigint, toBlock: bigint, chunkSize: bigint, confirmations: number): Promise<StrategyRecord[]> {
    if (fromBlock > toBlock) return [];
    const records: StrategyRecord[] = [];
    const knownTargetHashes = new Set<string>();
    const historicalRecords = await readJsonl<Pick<StrategyRecord, "strategyHash" | "status" | "aqua">>(this.recordsPath);
    for (const record of historicalRecords) {
      const aqua = record.aqua ?? this.deployments[0]?.aqua;
      if (aqua === undefined) continue;
      const key = lifecycleKey(aqua, record.strategyHash);
      if (record.status === "active") knownTargetHashes.add(key);
      if (record.status === "docked") knownTargetHashes.delete(key);
    }

    for (let cursor = fromBlock; cursor <= toBlock; cursor += chunkSize) {
      const end = cursor + chunkSize - 1n > toBlock ? toBlock : cursor + chunkSize - 1n;
      const logs = await this.rpc.request<RpcLog[]>("eth_getLogs", [{
        address: this.deployments.map((deployment) => deployment.aqua),
        fromBlock: toHex(cursor),
        toBlock: toHex(end),
        topics: [[eventTopics.shipped, eventTopics.docked, eventTopics.pulled, eventTopics.pushed]],
      }]);
      const pending = new Map<string, PendingShip>();

      for (const log of logs) {
        try {
          if (log.topics[0] === eventTopics.shipped) {
            const [maker, app, strategyHash, strategy] = decodeAbiParameters([
              { type: "address" }, { type: "address" }, { type: "bytes32" }, { type: "bytes" },
            ], log.data);
            if (keccak256(strategy) !== strategyHash) throw new Error(`Strategy hash mismatch in ${log.transactionHash}`);
            const deployment = matchingDeployment(this.deployments, log.address, getAddress(app));
            if (deployment === undefined) continue;
            pending.set(lifecycleKey(log.address, strategyHash), {
              log,
              deployment,
              maker: getAddress(maker),
              app: getAddress(app),
              strategyHash,
              strategy,
              order: decodeOrder(strategy),
              tokens: [],
              amounts: [],
            });
          } else if (log.topics[0] === eventTopics.pushed) {
            const [strategyHash, token, amount] = decodeBalanceEvent(log);
            const ship = pending.get(lifecycleKey(log.address, strategyHash));
            if (ship?.log.transactionHash === log.transactionHash) {
              ship.tokens.push(token);
              ship.amounts.push(amount);
            }
          }
        } catch (error) {
          await appendJsonl("data/scanner-errors.jsonl", { timestamp: new Date().toISOString(), transactionHash: log.transactionHash, error: errorMessage(error) });
        }
      }

      for (const ship of pending.values()) {
        const tokens = ship.tokens.length >= 2 ? ship.tokens : [ship.order.tokenA, ship.order.tokenB];
        if (!isMonitoredPair(tokens)) continue;
        ship.order.tokenA = tokens[0]!;
        ship.order.tokenB = tokens[1]!;
        const key = lifecycleKey(ship.log.address, ship.strategyHash);
        knownTargetHashes.add(key);
        const gateToken = requiredOriginToken(ship.order);
        const record: StrategyRecord = {
          id: `${ship.deployment.name}:${ship.strategyHash}:${BigInt(ship.log.blockNumber)}:${Number(BigInt(ship.log.logIndex))}`,
          detectedAt: new Date().toISOString(),
          blockNumber: BigInt(ship.log.blockNumber),
          blockHash: ship.log.blockHash,
          transactionHash: ship.log.transactionHash,
          logIndex: Number(BigInt(ship.log.logIndex)),
          confirmations,
          status: ship.log.removed ? "removed" : "active",
          maker: ship.maker,
          app: ship.app,
          strategyHash: ship.strategyHash,
          strategy: ship.strategy,
          deployment: ship.deployment.name,
          aqua: ship.deployment.aqua,
          initialTokens: tokens,
          initialAmounts: ship.amounts,
          monitoredSymbols: monitoredSymbols(tokens),
          ...(gateToken === undefined ? {} : { requiredOriginToken: gateToken }),
          order: ship.order,
        };
        records.push(record);
        await appendJsonl(this.recordsPath, record);
      }

      for (const log of logs) {
        if (log.topics[0] === eventTopics.docked) {
          const [maker, app, strategyHash] = decodeAbiParameters([
            { type: "address" }, { type: "address" }, { type: "bytes32" },
          ], log.data);
          const deployment = matchingDeployment(this.deployments, log.address, getAddress(app));
          const key = lifecycleKey(log.address, strategyHash);
          if (deployment === undefined || !knownTargetHashes.has(key)) continue;
          const record: StrategyRecord = {
            id: `${deployment.name}:${strategyHash}:${BigInt(log.blockNumber)}:${Number(BigInt(log.logIndex))}`,
            detectedAt: new Date().toISOString(),
            blockNumber: BigInt(log.blockNumber),
            blockHash: log.blockHash,
            transactionHash: log.transactionHash,
            logIndex: Number(BigInt(log.logIndex)),
            confirmations,
            status: log.removed ? "removed" : "docked",
            maker: getAddress(maker),
            app: getAddress(app),
            strategyHash,
            strategy: "0x",
            deployment: deployment.name,
            aqua: deployment.aqua,
          };
          records.push(record);
          knownTargetHashes.delete(key);
          await appendJsonl(this.recordsPath, record);
          continue;
        }

        if (log.topics[0] !== eventTopics.pushed && log.topics[0] !== eventTopics.pulled) continue;
        const [strategyHash, token, amount] = decodeBalanceEvent(log);
        const key = lifecycleKey(log.address, strategyHash);
        if (!knownTargetHashes.has(key)) continue;
        const initialShip = pending.get(key);
        if (log.topics[0] === eventTopics.pushed && initialShip?.log.transactionHash === log.transactionHash) continue;
        await appendJsonl("data/strategy-activity.jsonl", {
          blockNumber: BigInt(log.blockNumber),
          blockHash: log.blockHash,
          transactionHash: log.transactionHash,
          logIndex: Number(BigInt(log.logIndex)),
          aqua: log.address,
          event: log.topics[0] === eventTopics.pushed ? "Pushed" : "Pulled",
          strategyHash,
          token,
          amount,
        });
      }

      const header = await blockHeader(this.rpc, end);
      await writeJson(this.checkpointPath, { blockNumber: end.toString(), blockHash: header.hash });
    }
    return records;
  }

  public async activeStrategyRecords(): Promise<StrategyRecord[]> {
    type StoredRecord = Omit<StrategyRecord, "blockNumber" | "initialAmounts" | "order" | "deployment"> & {
      blockNumber: bigint | string;
      initialAmounts?: Array<bigint | string>;
      order?: Omit<DecodedOrder, "traits"> & { traits: bigint | string };
      deployment?: StrategyRecord["deployment"] | "legacy-bsc" | "production";
    };

    const historicalRecords = await readJsonl<StoredRecord>(this.recordsPath);
    const active = new Map<string, StrategyRecord>();
    for (const stored of historicalRecords) {
      const aqua = stored.aqua ?? this.deployments[0]?.aqua;
      if (aqua === undefined) continue;
      const deployment = matchingDeployment(this.deployments, aqua, stored.app);
      if (deployment === undefined) continue;
      const {
        blockNumber: storedBlockNumber,
        initialAmounts: storedInitialAmounts,
        order: storedOrder,
        deployment: storedDeployment,
        ...baseRecord
      } = stored;
      void storedDeployment;
      const record: StrategyRecord = {
        ...baseRecord,
        blockNumber: BigInt(storedBlockNumber),
        deployment: deployment.name,
        aqua: deployment.aqua,
        ...(storedInitialAmounts === undefined ? {} : { initialAmounts: storedInitialAmounts.map((amount) => BigInt(amount)) }),
        ...(storedOrder === undefined ? {} : { order: { ...storedOrder, traits: BigInt(storedOrder.traits) } }),
      };
      const key = lifecycleKey(aqua, record.strategyHash);
      if (record.status === "active") active.set(key, record);
      if (record.status === "docked" || record.status === "removed") active.delete(key);
    }
    return [...active.values()];
  }

  public async activeStrategies(): Promise<Array<Pick<StrategyRecord, "id" | "strategyHash" | "order">>> {
    return (await this.activeStrategyRecords()).map((record) => ({
      id: record.id,
      strategyHash: record.strategyHash,
      ...(record.order === undefined ? {} : { order: record.order }),
    }));
  }

  public async safeHead(confirmations: number): Promise<bigint> {
    const latest = await this.rpc.latestBlockNumber();
    return latest > BigInt(confirmations) ? latest - BigInt(confirmations) : 0n;
  }

  public async resumeFrom(configuredStart: bigint, confirmations: number): Promise<bigint> {
    const checkpoint = await readJson<ScanCheckpoint>(this.checkpointPath);
    if (checkpoint === undefined) return configuredStart;
    const storedBlock = BigInt(checkpoint.blockNumber);
    try {
      const current = await blockHeader(this.rpc, storedBlock);
      if (current.hash === checkpoint.blockHash) return storedBlock + 1n;
    } catch (error) {
      void errorMessage(error);
    }
    const rewind = BigInt(confirmations + 1);
    return storedBlock > rewind ? storedBlock - rewind : configuredStart;
  }
}