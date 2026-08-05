import { keccak256, toHex, type Address, type Hash, type Hex } from "viem";
import { AQUA_DEPLOYMENTS, type AquaDeployment } from "./constants.js";
import type { RpcPool } from "./rpc.js";
import type { RpcObservation } from "./types.js";

export interface ContractCodeIdentity {
  address: Address;
  codeHash: Hash;
  codeSize: number;
  observations: RpcObservation<Hex>[];
}

export interface DeploymentIntegritySnapshot {
  checkedAt: string;
  blockNumber: bigint;
  deployment: AquaDeployment["name"];
  aqua: ContractCodeIdentity;
  swapVm: ContractCodeIdentity;
  valid: true;
}

async function verifyContractCode(
  rpc: RpcPool,
  address: Address,
  expectedCodeHash: Hash,
  blockNumber: bigint,
): Promise<ContractCodeIdentity> {
  const { value, observations } = await rpc.requireAgreement<Hex>("eth_getCode", [address, toHex(blockNumber)]);
  if (value === "0x") throw new Error(`Canonical contract has no bytecode: ${address}`);
  const codeHash = keccak256(value);
  if (codeHash.toLowerCase() !== expectedCodeHash.toLowerCase()) {
    throw new Error(`Canonical contract code hash mismatch for ${address}: expected ${expectedCodeHash}, received ${codeHash}`);
  }
  return { address, codeHash, codeSize: (value.length - 2) / 2, observations };
}

export async function verifyDeploymentIntegrity(
  rpc: RpcPool,
  deployment: AquaDeployment,
  blockNumber: bigint,
): Promise<DeploymentIntegritySnapshot> {
  const [aqua, swapVm] = await Promise.all([
    verifyContractCode(rpc, deployment.aqua, deployment.aquaCodeHash, blockNumber),
    verifyContractCode(rpc, deployment.swapVm, deployment.swapVmCodeHash, blockNumber),
  ]);
  return {
    checkedAt: new Date().toISOString(),
    blockNumber,
    deployment: deployment.name,
    aqua,
    swapVm,
    valid: true,
  };
}

export async function verifyCanonicalDeployment(
  rpc: RpcPool,
  blockNumber: bigint,
): Promise<DeploymentIntegritySnapshot> {
  const deployment = AQUA_DEPLOYMENTS[0];
  if (deployment === undefined) throw new Error("Canonical Aqua deployment is not configured");
  return await verifyDeploymentIntegrity(rpc, deployment, blockNumber);
}