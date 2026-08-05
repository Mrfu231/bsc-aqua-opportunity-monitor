import { join } from "node:path";
import {
  decodeEventLog,
  decodeFunctionData,
  getAddress,
  isAddress,
  toFunctionSelector,
  type Address,
  type Hash,
  type Hex,
} from "viem";
import { aquaAbi, deployedSwapVmAbi, erc20Abi, smartAccountAbi } from "./contracts.js";
import { ADDRESSES } from "./constants.js";
import { errorMessage } from "./json.js";
import { RpcPool, type RpcReceipt, type RpcTransaction } from "./rpc.js";
import { writeJson } from "./store.js";

interface RpcBlock {
  number: Hex;
  hash: Hash;
  timestamp: Hex;
}

interface DecodedCall {
  depth: number;
  target: Address;
  value: bigint;
  selector: Hex;
  contract: string;
  function: string;
  args?: unknown;
  children?: DecodedCall[];
}

function contractLabel(address: Address): string {
  const match = Object.entries(ADDRESSES).find(([, value]) => value.toLowerCase() === address.toLowerCase());
  return match?.[0] ?? "unknown";
}

function decodeCall(target: Address, data: Hex, value = 0n, depth = 0): DecodedCall {
  const selector = data.length >= 10 ? data.slice(0, 10) as Hex : "0x";
  const base = { depth, target: getAddress(target), value, selector, contract: contractLabel(target) };
  const attempts = [
    { label: "smart-account", abi: smartAccountAbi },
    { label: "Aqua", abi: aquaAbi },
    { label: "SwapVM", abi: deployedSwapVmAbi },
    { label: "ERC-20", abi: erc20Abi },
  ] as const;
  for (const attempt of attempts) {
    try {
      const decoded = decodeFunctionData({ abi: attempt.abi, data });
      const result: DecodedCall = { ...base, contract: attempt.label, function: decoded.functionName, args: decoded.args };
      if (decoded.functionName === "execute") {
        const calls = decoded.args[0] as readonly { target: Address; value: bigint; data: Hex }[];
        result.children = calls.map((call) => decodeCall(call.target, call.data, call.value, depth + 1));
      }
      return result;
    } catch {
      // Try the next ABI.
    }
  }
  return { ...base, function: selector === "0x" ? "receive/fallback" : "unknown" };
}

function decodeLog(log: RpcReceipt["logs"][number]): Record<string, unknown> {
  const attempts = [
    { label: "Aqua", abi: aquaAbi },
    { label: "ERC-20", abi: erc20Abi },
    { label: "SwapVM", abi: deployedSwapVmAbi },
    { label: "smart-account", abi: smartAccountAbi },
  ] as const;
  for (const attempt of attempts) {
    try {
      const decoded = decodeEventLog({ abi: attempt.abi, data: log.data, topics: log.topics });
      return { address: log.address, contract: attempt.label, event: decoded.eventName, args: decoded.args };
    } catch {
      // Try the next ABI.
    }
  }
  return { address: log.address, contract: contractLabel(log.address), event: "unknown", topics: log.topics, data: log.data };
}

function transferDeltas(receipt: RpcReceipt): Record<string, Record<string, bigint>> {
  const deltas: Record<string, Record<string, bigint>> = {};
  for (const log of receipt.logs) {
    try {
      const decoded = decodeEventLog({ abi: erc20Abi, eventName: "Transfer", data: log.data, topics: log.topics });
      const { from, to, value } = decoded.args;
      const token = getAddress(log.address);
      deltas[token] ??= {};
      const tokenDeltas = deltas[token];
      const fromKey = getAddress(from);
      const toKey = getAddress(to);
      tokenDeltas[fromKey] = (tokenDeltas[fromKey] ?? 0n) - value;
      tokenDeltas[toKey] = (tokenDeltas[toKey] ?? 0n) + value;
    } catch {
      // Not a standard Transfer event.
    }
  }
  return deltas;
}

function delegationFromCode(code: Hex): Address | undefined {
  if (!/^0xef0100[0-9a-fA-F]{40}$/u.test(code)) return undefined;
  const candidate = `0x${code.slice(8)}`;
  return isAddress(candidate) ? getAddress(candidate) : undefined;
}

const implementationSlot = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";

export async function analyzeTransaction(rpc: RpcPool, hash: Hash): Promise<Record<string, unknown>> {
  const transaction = await rpc.request<RpcTransaction | null>("eth_getTransactionByHash", [hash]);
  const receipt = await rpc.request<RpcReceipt | null>("eth_getTransactionReceipt", [hash]);
  if (transaction === null || receipt === null) throw new Error(`Transaction or receipt not found: ${hash}`);
  const block = await rpc.request<RpcBlock | null>("eth_getBlockByHash", [receipt.blockHash, false]);
  if (block === null) throw new Error(`Block not found: ${receipt.blockHash}`);

  const addresses = new Set<Address>([
    getAddress(transaction.from),
    ...(transaction.to === null ? [] : [getAddress(transaction.to)]),
    ...receipt.logs.map((log) => getAddress(log.address)),
    ADDRESSES.aqua,
    ADDRESSES.swapVm,
  ]);
  const contracts: Record<string, unknown> = {};
  for (const address of addresses) {
    const [code, slot] = await Promise.all([
      rpc.request<Hex>("eth_getCode", [address, transaction.blockNumber]),
      rpc.request<Hex>("eth_getStorageAt", [address, implementationSlot, transaction.blockNumber]).catch((error: unknown) => `unavailable: ${errorMessage(error)}`),
    ]);
    contracts[address] = {
      label: contractLabel(address),
      code,
      codeSizeBytes: (code.length - 2) / 2,
      eip7702Delegation: delegationFromCode(code),
      eip1967ImplementationSlot: slot,
    };
  }

  const traceObservations = await rpc.observe<unknown>("debug_traceTransaction", [hash, { tracer: "callTracer", timeout: "10s" }]);
  const decodedLogs = receipt.logs.map(decodeLog);
  const gasUsed = BigInt(receipt.gasUsed);
  const effectiveGasPrice = BigInt(receipt.effectiveGasPrice);
  const analysis = {
    hash,
    chainId: 56,
    status: BigInt(receipt.status) === 1n ? "success" : "reverted",
    blockNumber: BigInt(receipt.blockNumber),
    blockHash: receipt.blockHash,
    blockTimestamp: new Date(Number(BigInt(block.timestamp)) * 1000).toISOString(),
    from: getAddress(transaction.from),
    to: transaction.to === null ? null : getAddress(transaction.to),
    topLevelSelector: transaction.input.slice(0, 10),
    topLevelSignatureKnown: transaction.input.startsWith(toFunctionSelector("execute((address,uint256,bytes)[])")),
    decodedCallTree: transaction.to === null ? undefined : decodeCall(transaction.to, transaction.input, BigInt(transaction.value)),
    decodedLogs,
    transferDeltas: transferDeltas(receipt),
    gas: {
      gasUsed,
      effectiveGasPriceWei: effectiveGasPrice,
      effectiveGasPriceGwei: Number(effectiveGasPrice) / 1e9,
      actualFeeWei: gasUsed * effectiveGasPrice,
    },
    contracts,
    trace: {
      source: "debug_traceTransaction/callTracer",
      observations: traceObservations,
      complete: traceObservations.some((item) => item.ok),
      limitation: traceObservations.some((item) => item.ok)
        ? undefined
        : "No configured public RPC exposed historical callTracer state; the calldata call tree and receipt logs remain independently reproducible.",
    },
  };

  const directory = join("data", "raw", hash);
  await Promise.all([
    writeJson(join(directory, "transaction.json"), transaction),
    writeJson(join(directory, "receipt.json"), receipt),
    writeJson(join(directory, "block.json"), block),
    writeJson(join(directory, "input.json"), { input: transaction.input }),
    writeJson(join(directory, "logs.json"), receipt.logs),
    writeJson(join(directory, "trace.json"), analysis.trace),
    writeJson(join(directory, "contracts.json"), contracts),
    writeJson(join(directory, "analysis.json"), analysis),
  ]);
  return analysis;
}
