import { argument, flag } from "../args.js";
import { AquaScanner } from "../aqua-scanner.js";
import { loadConfig } from "../config.js";
import { ANCHOR_TOKENS, AQUA_DEPLOYMENTS, TARGET_TOKENS } from "../constants.js";
import { ExecutionAccessProbe } from "../execution-access.js";
import { stringify } from "../json.js";
import { RpcPool } from "../rpc.js";
import { appendJsonl } from "../store.js";

const config = loadConfig();
const rpc = new RpcPool(config.rpcUrls);
const scanner = new AquaScanner(rpc);

async function cycle(): Promise<void> {
  const safeHead = await scanner.safeHead(config.confirmations);
  const explicit = argument("from-block");
  const from = explicit === "latest" ? safeHead : explicit === undefined
    ? await scanner.resumeFrom(config.startBlock, config.confirmations) : BigInt(explicit);
  const records = await scanner.scanRange(from, safeHead, config.logChunkSize, config.confirmations);
  const activeRecords = await scanner.activeStrategies();
  const accessProbe = new ExecutionAccessProbe(rpc, config.walletAddress, config.resolverAddresses, safeHead);
  const accessSnapshots = await Promise.all(activeRecords.map(async (record) => await accessProbe.assess(record)));
  for (const snapshot of accessSnapshots) await appendJsonl("data/execution-access.jsonl", snapshot);

  const accessCounts: Record<string, number> = {};
  for (const snapshot of accessSnapshots) {
    accessCounts[snapshot.classification] = (accessCounts[snapshot.classification] ?? 0) + 1;
  }
  const run = {
    timestamp: new Date().toISOString(),
    fromBlock: from,
    safeHead,
    records: records.length,
    activeStrategies: activeRecords.length,
    accessCounts,
    monitorUniverse: {
      targets: TARGET_TOKENS.map((token) => token.symbol),
      anchors: ANCHOR_TOKENS.map((token) => token.symbol),
      deployments: AQUA_DEPLOYMENTS.map((deployment) => deployment.name),
    },
    executionEnabled: false,
  };
  await appendJsonl("data/monitor-runs.jsonl", run);
  console.log(stringify(run));
}

await cycle();
if (!flag("once")) setInterval(() => { void cycle().catch((error: unknown) => console.error(error)); }, config.pollIntervalMs);