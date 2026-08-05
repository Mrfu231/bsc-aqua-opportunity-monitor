import { parseAbi, parseAbiItem } from "viem";

export const smartAccountAbi = parseAbi([
  "function execute((address target,uint256 value,bytes data)[] calls) payable",
  "event Executed(address indexed caller,uint256 nonce)",
]);

export const erc20Abi = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function transfer(address,uint256) returns (bool)",
  "event Transfer(address indexed from,address indexed to,uint256 value)",
  "event Approval(address indexed owner,address indexed spender,uint256 value)",
]);

export const aquaAbi = parseAbi([
  "function ship(address app,bytes strategy,address[] tokens,uint256[] amounts) returns (bytes32 strategyHash)",
  "function dock(address app,bytes32 strategyHash,address[] tokens)",
  "function rawBalances(address maker,address app,bytes32 strategyHash,address token) view returns (uint248 balance,uint8 tokensCount)",
  "function safeBalances(address maker,address app,bytes32 strategyHash,address token0,address token1) view returns (uint256 balance0,uint256 balance1)",
  "event Shipped(address maker,address app,bytes32 strategyHash,bytes strategy)",
  "event Docked(address maker,address app,bytes32 strategyHash)",
  "event Pulled(address maker,address app,bytes32 strategyHash,address token,uint256 amount)",
  "event Pushed(address maker,address app,bytes32 strategyHash,address token,uint256 amount)",
]);

// ABI verified on the deployed BSC AquaSwapVMRouter. It predates the current
// main-branch ABI and includes explicit tokenIn/tokenOut quote parameters.
export const deployedSwapVmAbi = parseAbi([
  "function quote((address maker,uint256 traits,bytes data) order,address tokenIn,address tokenOut,uint256 amount,bytes takerTraitsAndData) view returns (uint256 amountIn,uint256 amountOut,bytes32 orderHash)",
  "function swap((address maker,uint256 traits,bytes data) order,address tokenIn,address tokenOut,uint256 amount,bytes takerTraitsAndData) payable returns (uint256 amountIn,uint256 amountOut,bytes32 orderHash)",
  "event Swapped(bytes32 orderHash,address maker,address taker,address tokenIn,address tokenOut,uint256 amountIn,uint256 amountOut)",
]);

export const transferEvent = parseAbiItem("event Transfer(address indexed from,address indexed to,uint256 value)");
export const approvalEvent = parseAbiItem("event Approval(address indexed owner,address indexed spender,uint256 value)");
export const shippedEvent = parseAbiItem("event Shipped(address maker,address app,bytes32 strategyHash,bytes strategy)");
export const dockedEvent = parseAbiItem("event Docked(address maker,address app,bytes32 strategyHash)");
export const pulledEvent = parseAbiItem("event Pulled(address maker,address app,bytes32 strategyHash,address token,uint256 amount)");
export const pushedEvent = parseAbiItem("event Pushed(address maker,address app,bytes32 strategyHash,address token,uint256 amount)");
