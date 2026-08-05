import { getAddress } from "viem";
import { argument } from "../args.js";
import { loadConfig } from "../config.js";
import { ADDRESSES } from "../constants.js";
import { stringify } from "../json.js";
import { RpcPool } from "../rpc.js";
import { simulateHistoricalQqqb } from "../simulator.js";

const config = loadConfig();
const id = argument("opportunity") ?? "historical-qqqb-self-liquidity";
if (id !== "historical-qqqb-self-liquidity") throw new Error(`Unknown opportunity id: ${id}`);
const from = getAddress(argument("from") ?? (config.walletAddress === "0x0000000000000000000000000000000000000000" ? ADDRESSES.targetAccount : config.walletAddress));
const record = await simulateHistoricalQqqb(new RpcPool(config.rpcUrls), from, id);
console.log(stringify(record));
