import { argument } from "../args.js";
import { loadConfig } from "../config.js";
import { BLOCKS } from "../constants.js";
import { stringify } from "../json.js";
import { RpcPool } from "../rpc.js";
import { AquaScanner } from "../aqua-scanner.js";

const config = loadConfig();
const from = BigInt(argument("from-block") ?? BLOCKS.qqqbShip);
const to = BigInt(argument("to-block") ?? BLOCKS.dockBoth);
const scanner = new AquaScanner(new RpcPool(config.rpcUrls), "data/historical-strategies.jsonl", "data/historical-checkpoint.json");
const records = await scanner.scanRange(from, to, config.logChunkSize, config.confirmations);
console.log(stringify({ fromBlock: from, toBlock: to, matchingRecords: records.length, records }));
