import { decodeAbiParameters, getAddress, zeroAddress, type Address, type Hex } from "viem";
import { decodeProgram } from "./aqua.js";
import type { DecodedOrder } from "./types.js";

const deployedOrderParameter = [{
  type: "tuple",
  components: [
    { name: "maker", type: "address" },
    { name: "traits", type: "uint256" },
    { name: "data", type: "bytes" },
  ],
}] as const;

// The verified BSC deployment predates the current SwapVM main branch: tokenIn
// and tokenOut are explicit quote/swap arguments, so Order.data is the program
// itself. Token membership is reconstructed from Aqua's adjacent Pushed logs.
export function decodeDeployedOrder(
  strategy: Hex,
  tokenA: Address = zeroAddress,
  tokenB: Address = zeroAddress,
): DecodedOrder {
  const [order] = decodeAbiParameters(deployedOrderParameter, strategy);
  const maker = getAddress(order.maker);
  const receiverBits = order.traits & ((1n << 160n) - 1n);
  const receiver = receiverBits === 0n
    ? maker
    : getAddress(`0x${receiverBits.toString(16).padStart(40, "0")}`);
  return {
    maker,
    receiver,
    traits: order.traits,
    tokenA: getAddress(tokenA),
    tokenB: getAddress(tokenB),
    program: order.data,
    aquaBacked: (order.traits & (1n << 254n)) !== 0n,
    hasHooks: (order.traits & (((1n << 4n) - 1n) << 249n)) !== 0n,
    instructions: decodeProgram(order.data),
  };
}
