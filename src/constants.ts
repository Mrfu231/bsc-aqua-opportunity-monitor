import type { Address, Hash, Hex } from "viem";

export const CHAIN_ID = 56;

export const ADDRESSES = {
  targetAccount: "0x3eb1c0efee650708bf8e21283653785aa768e6e5" as Address,
  delegationImplementation: "0xe40ccb2d94975c51bff0c004efdfd9b3a5796fa4" as Address,
  qqqb: "0x205812cdbed920aff76c6580abd681a46d11efc7" as Address,
  usdt: "0x55d398326f99059ff775485246999027b3197955" as Address,
  oneInch: "0x111111111117dc0aa78b770fa6a738034120c302" as Address,
  aqua: "0x1111113ccf1426a8e30e2bff5e005d929bf6a90a" as Address,
  swapVm: "0x111111338c5091e8440b67b168bae16a668ac0de" as Address,
  aggregationRouterV6: "0x111111125421ca6dc452d289314280a0f8842a65" as Address,
  oneInchExecutor: "0x11111605ef067242653c980b8f6f1ffe50305afe" as Address,
  kycNft: "0x26ffc7d378e8e49be2c483295a3e3e511f96a468" as Address,
  aquaFeeRecipient: "0x8063d4faf54bf8c898dc6ddc689c76ab12b4614a" as Address,
} as const;

export interface TokenDefinition {
  symbol: string;
  address: Address;
}

export interface AquaDeployment {
  name: "legacy-bsc" | "production";
  aqua: Address;
  swapVm: Address;
  orderEncoding: "program-only" | "tokens-and-program";
}

// The five targets are based on observed BSC Aqua Ship activity. Stablecoins
// remain always-on quote anchors and do not consume one of the five slots.
export const TARGET_TOKENS = [
  { symbol: "1INCH", address: ADDRESSES.oneInch },
  { symbol: "QQQB", address: ADDRESSES.qqqb },
  { symbol: "GOOGLon", address: "0x091fc7778e6932d4009b087b191d1ee3bac5729a" as Address },
  { symbol: "TSLAon", address: "0x2494b603319d4d9f9715c9f4496d9e0364b59d93" as Address },
  { symbol: "NVDAon", address: "0xa9ee28c80f960b889dfbd1902055218cba016f75" as Address },
] as const satisfies readonly TokenDefinition[];

export const ANCHOR_TOKENS = [
  { symbol: "USDT", address: ADDRESSES.usdt },
  { symbol: "USDC", address: "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d" as Address },
] as const satisfies readonly TokenDefinition[];

export const AQUA_DEPLOYMENTS = [
  {
    name: "legacy-bsc",
    aqua: ADDRESSES.aqua,
    swapVm: ADDRESSES.swapVm,
    orderEncoding: "program-only",
  },
  {
    name: "production",
    aqua: "0x499943e74fb0ce105688beee8ef2abec5d936d31" as Address,
    swapVm: "0x8fdd04dbf6111437b44bbca99c28882434e0958f" as Address,
    orderEncoding: "tokens-and-program",
  },
] as const satisfies readonly AquaDeployment[];

// These are currently observed 1inch resolver origins that hold the SwapVM
// access NFT. They are configurable because resolver membership can change.
export const DEFAULT_RESOLVERS = [
  "0x7b49bc3ebbdf7322f31c6449320382bbec3be1b6",
  "0x70e59f9c304e4d5096bd408b571e2dcd99c3120b",
  "0xe99bd1c2dd70cd58e5efd47887991700e7318ce2",
] as const satisfies readonly Address[];

export const TX = {
  supplied: "0xa07ded7478462dbd197b723d058158c00d52591e33734967fcf5ba23bee2b195" as Hash,
  qqqbBuy: "0xbc0f5c9a50843bbcc499329e975efd0f324b259bf29982f34218427c81ce2eba" as Hash,
  qqqbShip: "0x049c204fa864fa87ff2a2370c380147084162083ff360086919951185988f841" as Hash,
  dockBoth: "0xc88409ff480273473c540cd981d62d8fa7696d74909b79022f2068e63f912b43" as Hash,
} as const;

export const BLOCKS = {
  qqqbBuy: 113_385_339n,
  qqqbShip: 113_385_825n,
  supplied: 113_402_253n,
  dockBoth: 113_990_456n,
} as const;

export const STRATEGIES = {
  qqqb: "0x1b0b80f392e6c3d5255fcc00d6772fe847e30d8a07f598663e03c1303a54c2a4" as Hash,
  oneInch: "0xee95bbe8a47af131357c45e021823dce7b3c41f0643e72ab582118dfce7ed6f1" as Hash,
} as const;

export const QQQB_PROGRAM = "0x211426ffc7d378e8e49be2c483295a3e3e511f96a4681c1800196e6b8063d4faf54bf8c898dc6ddc689c76ab12b4614a124000000000000000000000000000000000000000000000000146a25a2448540f17000000000000000000000000000000000000000000000001900b25dd53e6565915040098968011001408592ad9e90437be0b" as Hex;

export const HISTORICAL_QQQB = {
  boughtUsdt: 100_000000000000000000n,
  receivedQqqb: 145_515987257200499n,
  shippedQqqb: 145_511826913416336n,
  shippedUsdt: 122_089999999999999998n,
} as const;
