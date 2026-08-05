import {
  ChainId,
  CurrencyAmount,
  Percent,
  Token,
  TradeType,
} from "@pancakeswap/sdk";
import {
  PoolType,
  RouteType,
  SMART_ROUTER_ADDRESSES,
  SmartRouter,
  SwapRouter,
} from "@pancakeswap/smart-router";
import {
  createPublicClient,
  getAddress,
  http,
  keccak256,
  parseAbi,
  toHex,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { bsc } from "viem/chains";
import { errorMessage } from "./json.js";
import type {
  ExternalQuoteProvider,
  ExternalQuoteRequest,
  QuoteLeg,
  QuoteRpcObservation,
} from "./quote-engine.js";

const erc20MetadataAbi = parseAbi([
  "function decimals() view returns (uint8)",
]);

const chainlinkFeedAbi = parseAbi([
  "function decimals() view returns (uint8)",
  "function latestRoundData() view returns (uint80 roundId,int256 answer,uint256 startedAt,uint256 updatedAt,uint80 answeredInRound)",
]);

export const BNB_USD_FEED = "0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE" as Address;
export const PANCAKE_SMART_ROUTER = SMART_ROUTER_ADDRESSES[ChainId.BSC] as Address;

const MAX_ORACLE_AGE_SECONDS = 3_600n;
const REQUIRED_EXCLUSION = "AQUA";
const ALLOWED_ROUTE_TYPES = new Set([RouteType.V2, RouteType.V3, RouteType.MIXED]);
const ALLOWED_POOL_TYPES = new Set([PoolType.V2, PoolType.V3]);

type ExactInputTrade = NonNullable<Awaited<ReturnType<typeof SmartRouter.getBestTrade>>>;

export interface PancakeEndpointQuote {
  endpoint: string;
  blockHash: Hex;
  amountOut: bigint;
  calldata: Hex;
  target: Address;
  gasEstimate: bigint;
  gasUsd: number;
  nativeTokenUsd: number;
  routeFingerprint: string;
  liquiditySources: string[];
}

export type PancakeEndpointQuoter = (
  endpoint: string,
  request: ExternalQuoteRequest,
) => Promise<PancakeEndpointQuote>;

export interface PancakeSmartRouterOptions {
  endpoints: string[];
  recipient: Address;
  maxGasGwei: number;
  slippageBps?: number;
  endpointQuoter?: PancakeEndpointQuoter;
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

export function pinEthCallPayloadToBlock(payload: unknown, blockTag: Hex): unknown {
  if (isUnknownArray(payload)) {
    return payload.map((entry) => pinEthCallPayloadToBlock(entry, blockTag));
  }
  if (typeof payload !== "object" || payload === null) return payload;

  const request = payload as Record<string, unknown>;
  if (request.method !== "eth_call") return payload;
  if (!isUnknownArray(request.params) || request.params.length === 0) {
    throw new Error("Pinned Pancake eth_call has no call parameters");
  }

  const params = [...request.params];
  const suppliedBlock = params[1];
  if (suppliedBlock !== undefined && suppliedBlock !== "latest" && suppliedBlock !== blockTag) {
    throw new Error(`Pancake eth_call requested ${JSON.stringify(suppliedBlock)}, expected ${blockTag}`);
  }
  params[1] = blockTag;
  return { ...request, params };
}

function clientFor(endpoint: string, blockNumber: bigint): PublicClient {
  const blockTag = toHex(blockNumber);
  const pinnedFetch: typeof fetch = async (input, init) => {
    if (typeof init?.body !== "string") throw new Error("Pinned Pancake transport requires a JSON string body");
    const payload = JSON.parse(init.body) as unknown;
    const pinnedPayload = pinEthCallPayloadToBlock(payload, blockTag);
    return globalThis.fetch(input, { ...init, body: JSON.stringify(pinnedPayload) });
  };
  return createPublicClient({
    chain: bsc,
    transport: http(endpoint, {
      fetchFn: pinnedFetch,
      retryCount: 0,
      timeout: 12_000,
    }),
    batch: { multicall: { batchSize: 1024 * 200 } },
  });
}

function agreementSignature(quote: PancakeEndpointQuote): string {
  return JSON.stringify({
    blockHash: quote.blockHash.toLowerCase(),
    amountOut: quote.amountOut.toString(),
    calldata: quote.calldata.toLowerCase(),
    target: quote.target.toLowerCase(),
    gasEstimate: quote.gasEstimate.toString(),
    nativeTokenUsd: quote.nativeTokenUsd,
    routeFingerprint: quote.routeFingerprint,
    liquiditySources: quote.liquiditySources,
  });
}

function currencyAddress(currency: ExactInputTrade["routes"][number]["path"][number]): Address {
  return currency.wrapped.address;
}

function routeEvidence(trade: ExactInputTrade): {
  liquiditySources: string[];
  routeFingerprint: string;
} {
  const liquiditySources = new Set<string>();
  const routes = trade.routes.map((route) => {
    if (!ALLOWED_ROUTE_TYPES.has(route.type)) {
      throw new Error(`Pancake route type is outside the V2/V3 allowlist: ${RouteType[route.type]}`);
    }
    const pools = route.pools.map((pool) => {
      if (!ALLOWED_POOL_TYPES.has(pool.type)) {
        throw new Error(`Pancake pool type is outside the V2/V3 allowlist: ${PoolType[pool.type]}`);
      }
      const source = pool.type === PoolType.V2 ? "PANCAKESWAP_V2" : "PANCAKESWAP_V3";
      liquiditySources.add(source);
      return {
        source,
        address: SmartRouter.getPoolAddress(pool).toLowerCase(),
      };
    });
    return {
      type: RouteType[route.type],
      percent: route.percent,
      path: route.path.map(currencyAddress).map((address) => address.toLowerCase()),
      pools,
    };
  });
  if (liquiditySources.size === 0) throw new Error("Pancake route has no V2/V3 liquidity-source evidence");
  return {
    liquiditySources: [...liquiditySources].sort(),
    routeFingerprint: JSON.stringify(routes),
  };
}

async function tokenAt(
  client: PublicClient,
  address: Address,
  blockNumber: bigint,
): Promise<Token> {
  const decimals = await client.readContract({
    address,
    abi: erc20MetadataAbi,
    functionName: "decimals",
    blockNumber,
  });
  return new Token(ChainId.BSC, address, decimals, address.slice(2, 8).toUpperCase());
}

async function nativeUsdAt(
  client: PublicClient,
  blockNumber: bigint,
  blockTimestamp: bigint,
): Promise<number> {
  const [decimals, round] = await Promise.all([
    client.readContract({
      address: BNB_USD_FEED,
      abi: chainlinkFeedAbi,
      functionName: "decimals",
      blockNumber,
    }),
    client.readContract({
      address: BNB_USD_FEED,
      abi: chainlinkFeedAbi,
      functionName: "latestRoundData",
      blockNumber,
    }),
  ]);
  const [roundId, answer, , updatedAt, answeredInRound] = round;
  if (answer <= 0n) throw new Error("Chainlink BNB/USD returned a non-positive answer");
  if (updatedAt === 0n || updatedAt > blockTimestamp) throw new Error("Chainlink BNB/USD timestamp is invalid");
  if (answeredInRound < roundId) throw new Error("Chainlink BNB/USD round is incomplete");
  if (blockTimestamp - updatedAt > MAX_ORACLE_AGE_SECONDS) throw new Error("Chainlink BNB/USD price is stale");
  return Number(answer) / (10 ** decimals);
}

export class PancakeSmartRouterProvider implements ExternalQuoteProvider {
  public readonly name = "pancakeswap-smart-router-v2-v3";
  private readonly endpoints: string[];
  private readonly recipient: Address;
  private readonly gasPriceWei: bigint;
  private readonly slippageBps: number;
  private readonly injectedEndpointQuoter: PancakeEndpointQuoter | undefined;

  public constructor(options: PancakeSmartRouterOptions) {
    this.endpoints = [...new Set(options.endpoints)];
    if (this.endpoints.length < 2) throw new Error("Pancake quotes require at least two independent RPC endpoints");
    if (!Number.isFinite(options.maxGasGwei) || options.maxGasGwei <= 0) {
      throw new Error("Pancake maxGasGwei must be positive");
    }
    this.recipient = getAddress(options.recipient);
    this.gasPriceWei = BigInt(Math.ceil(options.maxGasGwei * 1_000_000_000));
    this.slippageBps = options.slippageBps ?? 50;
    if (!Number.isInteger(this.slippageBps) || this.slippageBps < 0 || this.slippageBps > 500) {
      throw new Error("Pancake slippageBps must be an integer from 0 to 500");
    }
    this.injectedEndpointQuoter = options.endpointQuoter;
  }

  private async quoteEndpoint(endpoint: string, request: ExternalQuoteRequest): Promise<PancakeEndpointQuote> {
    const client = clientFor(endpoint, request.blockNumber);
    const block = await client.getBlock({ blockNumber: request.blockNumber });
    if (block.hash === null) throw new Error("Pinned Pancake quote block has no hash");

    const [tokenIn, tokenOut, nativeTokenUsd] = await Promise.all([
      tokenAt(client, request.tokenIn, request.blockNumber),
      tokenAt(client, request.tokenOut, request.blockNumber),
      nativeUsdAt(client, request.blockNumber, block.timestamp),
    ]);
    const pairs = await SmartRouter.getPairCombinations(tokenIn, tokenOut);
    const onChainProvider = () => client;
    const [v2Pools, v3Pools] = await Promise.all([
      SmartRouter.getV2PoolsOnChain(pairs, onChainProvider, request.blockNumber),
      SmartRouter.getV3PoolsWithoutTicksOnChain(pairs, onChainProvider, request.blockNumber),
    ]);
    const pools = [...v2Pools, ...v3Pools];
    if (pools.length === 0) throw new Error("No PancakeSwap V2/V3 pools found for the requested route");

    const trade = await SmartRouter.getBestTrade(
      CurrencyAmount.fromRawAmount(tokenIn, request.amountIn.toString()),
      tokenOut,
      TradeType.EXACT_INPUT,
      {
        gasPriceWei: this.gasPriceWei,
        maxHops: 2,
        maxSplits: 2,
        allowedPoolTypes: [PoolType.V2, PoolType.V3],
        poolProvider: SmartRouter.createStaticPoolProvider(pools),
        quoteProvider: SmartRouter.createQuoteProvider({
          onChainProvider,
          account: this.recipient,
        }),
        blockNumber: Number(request.blockNumber),
        nativeCurrencyUsdPrice: nativeTokenUsd,
        quoterOptimization: true,
      },
    );
    if (trade === null) throw new Error("PancakeSwap Smart Router found no exact-input trade");
    if (trade.blockNumber !== Number(request.blockNumber)) {
      throw new Error("PancakeSwap trade is not pinned to the requested block");
    }
    const evidence = routeEvidence(trade);
    const swap = SwapRouter.swapCallParameters(trade, {
      recipient: this.recipient,
      slippageTolerance: new Percent(this.slippageBps, 10_000),
      deadlineOrPreviousBlockhash: block.hash,
    });
    if (BigInt(swap.value) !== 0n) throw new Error("ERC20 Pancake route unexpectedly requires native value");

    const amountOut = BigInt(trade.outputAmount.quotient.toString());
    const gasEstimate = trade.gasEstimate;
    const gasUsd = (Number(gasEstimate * this.gasPriceWei) / 1e18) * nativeTokenUsd;
    return {
      endpoint,
      blockHash: block.hash,
      amountOut,
      calldata: swap.calldata,
      target: PANCAKE_SMART_ROUTER,
      gasEstimate,
      gasUsd,
      nativeTokenUsd,
      ...evidence,
    };
  }

  public async quote(request: ExternalQuoteRequest): Promise<QuoteLeg> {
    if (request.amountIn <= 0n) throw new Error("Pancake quote amount must be positive");
    const exclusions = new Set(request.excludedProtocols.map((value) => value.toUpperCase()));
    if (!exclusions.has(REQUIRED_EXCLUSION)) {
      throw new Error("Pancake external quote request must explicitly exclude Aqua");
    }

    const observations: QuoteRpcObservation[] = [];
    const successful: PancakeEndpointQuote[] = [];
    await Promise.all(this.endpoints.map(async (endpoint) => {
      try {
        const quote = this.injectedEndpointQuoter === undefined
          ? await this.quoteEndpoint(endpoint, request)
          : await this.injectedEndpointQuoter(endpoint, request);
        successful.push(quote);
        observations.push({
          endpoint,
          ok: true,
          amountOut: quote.amountOut.toString(),
          routeFingerprint: quote.routeFingerprint,
          blockHash: quote.blockHash,
          calldataHash: keccak256(quote.calldata),
          target: quote.target,
          gasEstimate: quote.gasEstimate.toString(),
          nativeTokenUsd: quote.nativeTokenUsd,
        });
      } catch (error) {
        observations.push({ endpoint, ok: false, error: errorMessage(error) });
      }
    }));
    if (successful.length < 2) {
      throw new Error(`Pancake quote lacks two successful RPC observations: ${JSON.stringify(observations)}`);
    }
    const signature = agreementSignature(successful[0]!);
    if (successful.some((quote) => agreementSignature(quote) !== signature)) {
      throw new Error(`Pancake RPC disagreement: ${JSON.stringify(observations)}`);
    }

    const agreed = successful[0]!;
    return {
      id: `pancake:${request.blockNumber}:${request.tokenIn}:${request.tokenOut}:${request.amountIn}`,
      provider: this.name,
      venue: "external",
      blockNumber: request.blockNumber,
      fixedBlock: true,
      tokenIn: request.tokenIn,
      tokenOut: request.tokenOut,
      amountIn: request.amountIn,
      amountOut: agreed.amountOut,
      executable: agreed.amountOut > 0n,
      simulation: "not-run",
      gasUsd: agreed.gasUsd,
      protocolFeeUsd: 0,
      containsAquaLiquidity: false,
      independenceVerified: true,
      liquiditySources: agreed.liquiditySources,
      invalidReasons: [],
      evidence: {
        liquiditySources: agreed.liquiditySources,
        routeFingerprint: agreed.routeFingerprint,
        gasEstimate: agreed.gasEstimate.toString(),
        gasPriceWei: this.gasPriceWei.toString(),
        nativeTokenUsd: agreed.nativeTokenUsd,
        observations,
      },
      calldata: agreed.calldata,
      calldataPurpose: "execution",
      target: agreed.target,
    };
  }
}