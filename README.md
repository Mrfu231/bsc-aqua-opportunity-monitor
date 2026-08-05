# BSC Aqua 多代币价差研究与只读监控

这是一个独立的、默认不可交易的 TypeScript/viem 项目。它用原始 BSC JSON-RPC 还原交易、发现 Aqua/SwapVM 策略、交叉读取状态、评估机会并以完全相同的 calldata 做 `eth_call`。核心路径不依赖 1inch API。

当前监控范围为 5 个目标资产 `1INCH / QQQB / GOOGLon / TSLAon / NVDAon`，并常驻 `USDT / USDC` 两个报价锚点。监控器只接受 1inch 官方仓库公布的 canonical Aqua `0x1111…a90a` 与 SwapVM `0x1111…c0de`，启动后会在同一安全区块由至少两个 RPC 校验运行时代码及固定 hash；其他地址不会被当成 Aqua。每个新策略分别输出 `directExecutable`（钱包直接调用）与 `resolverExecutable`（已配置 1inch resolver 路由）判定。resolver 列表通过 `RESOLVER_ADDRESSES` 配置，门槛余额必须至少两个 RPC 返回一致才会判定为可执行。

## 结论先行

用户描述的“约 100 USDT 买入、1inch 显示约 111 USDT 卖出”**没有链上成交证据，且不能作为利润**：

- 用户给出的交易 `0xa07d…b195` 是同一账户创建的 **1INCH/USDT** Aqua 策略，不含 QQQB。
- 真正买入交易 `0xbc0f…2eba` 的净变化是 `-100 USDT`、`+0.145515987257200499 QQQB`，另付 `0.000022190675844774 BNB` Gas。
- 随后的 QQQB 策略 `0x1b0b…c2a4` 是该用户自己作为 maker 提供的 QQQB/USDT 虚拟流动性；`ship` 不转走本金。
- 策略要求 `tx.origin` 持有 `0x26ff…a468` NFT。目标用户在策略创建区块和当前余额都为 0，因此普通直接调用会回滚。
- 门槛 NFT 持有者视角的历史 `quote` 经两个 RPC 一致返回 **91.693358332666208661 USDT**，不是 111；这仍只是静态报价，不是成交。
- 策略于区块 `113990456` 被 `dock`，当前四 RPC 一致显示虚拟余额为 0、`tokensCount=255`、授权为 0；相同 `swap` calldata 在四个 RPC 全部回滚。
- 当前净利润机会：**不存在**。

完整证据见 [历史交易分析](research/HISTORICAL_TX_ANALYSIS.md) 和 [复制可行性](research/REPLICATION_FEASIBILITY.md)。

## 当前报价策略

`pnpm quote:active` 会在一个已确认区块，对本地已发现的 active 策略按 `25 / 50 / 100 USDT(USDC)` 三档输入调用 canonical SwapVM，依次验证锚点→目标代币和目标代币→锚点两个方向。报价的 `origin` 必须经过门槛余额验证；若只能由 resolver 满足门槛，结果会明确标记 `accessPath=resolver`。

这里的 Aqua 双向往返只用于检查深度、方向和价格曲线，固定标记为 `diagnosticOnly=true`、`independentArbitrage=false`。它不能算利润，因为两腿使用同一个 LP。可进入利润判断的闭环必须同时满足：

- 恰好一腿来自 Aqua，另一腿来自明确排除 Aqua 流动性的独立外部路由；
- 两腿固定在同一安全区块，且第二腿输入严格等于第一腿输出；
- 两腿 calldata 均可执行，Gas 与协议费都有可验证的美元成本；
- 输入不超过 100 美元，净利润至少 3 美元，毛收益率至少 100 bps。

当前版本已接入 PancakeSwap Smart Router 的链上 V2/V3 池作为第一外部报价源。所有 Pancake `eth_call` 被强制锁到同一块，且至少两个独立 RPC 必须对区块哈希、输出、路由、calldata、Gas 与 BNB/USD 成本证据完全一致；路由证据不得包含 Aqua。它会生成 `cycle-candidates.jsonl`，但在两腿原子执行模拟完成前统一标记 `simulation=not-run`、`broadcastReady=false`，不会成为利润告警。

## 环境与安装

要求 Node.js 22+、pnpm 11+。

```bash
pnpm install
copy .env.example .env
```

`.env.example` 已配置四个公开只读端点的示例。BNB Chain 官方端点禁用 `eth_getLogs`，所以日志监听需要第三方端点；关键当前状态仍要求至少两个成功且一致的 RPC 结果。

## 命令

```bash
# 保存 transaction、receipt、block、logs、calldata、代码、trace 尝试和解码报告
pnpm analyze:tx --tx 0xa07ded7478462dbd197b723d058158c00d52591e33734967fcf5ba23bee2b195

# 连续监听；验收或巡检可加 --once --from-block latest
pnpm monitor

# 对已发现的 active 策略运行同块、三档、双向 Aqua 只读报价
pnpm quote:active

# 验证两个 RPC 对同块 25 USDT→1INCH Pancake 报价是否完全一致
pnpm probe:pancake

# 默认扫描 QQQB 策略创建至撤销区间，也可指定边界
pnpm scan:historical
pnpm scan:historical --from-block 113385825 --to-block 113385825

# 用目标账户作为 from，对准备执行的完全相同 swap calldata 做多 RPC eth_call
pnpm simulate --opportunity historical-qqqb-self-liquidity

pnpm typecheck
pnpm lint
pnpm test
```

公开 RPC 常限制历史状态和日志范围。默认扫描器按小块前进、保存 checkpoint；生产环境应使用两个付费 archive/WebSocket 节点替换示例端点。

## 输出

运行数据保存在 `data/`（已 gitignore）：

- `raw/<tx>/`: 原始交易、receipt、block、日志、代码、trace 尝试、结构化分析；
- `strategies.jsonl` / `historical-strategies.jsonl`: 策略生命周期、部署版本、资产符号和门槛代币；
- `deployment-integrity.jsonl`: canonical Aqua/SwapVM 的同块代码大小、hash 与逐 RPC observation；
- `execution-access.jsonl`: 钱包直连与 resolver 路由的多 RPC 可执行性快照；
- `aqua-quote-grid.jsonl`: active 策略的三档双向 Aqua 诊断报价（明确不是独立套利）；
- `cycle-candidates.jsonl`: Aqua/Pancake 独立闭环候选；原子模拟前禁止广播；
- `quote-errors.jsonl` / `quote-runs.jsonl`: 不可报价原因与每轮汇总；
- `opportunities.jsonl`: 候选、成本、深度、限制、模拟状态和失效原因；
- `simulations.jsonl`: 完全相同 calldata 的逐 RPC 成功或 revert；
- `checkpoint.json`: 已确认块高与块哈希，用于重组检测；
- `research-state.json`: 当前与撤单前状态探针。

## 安全边界

- `EXECUTION_ENABLED=false` 是第一道锁；执行守卫还要求显式 `--confirm-live`、本地私钥、最新状态、成功重模拟、余额/授权、独占 nonce、Gas/输入/利润阈值全部通过。
- 本研究版本**没有广播器**。即使修改环境变量，也不会签名、approve 或发送交易。
- 私钥只允许位于本项目本地 `.env`；不会写入代码、测试、日志或 JSONL。
- 不读取、不复制其他 LP 项目的 `.env`。

架构和运行语义见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

生产连续监控需要服务器，但初期只需靠近低延迟双 RPC 的小型 Linux VPS，不需要自建 BSC 节点。当前 5 个确认块属于研究通道，真正竞速还需新增按新区块触发的快速通道与原子执行模拟。规格、上线门槛和监控指标见 [服务器策略](docs/DEPLOYMENT.md)。

## 权威参考

- [1inch Aqua 官方仓库](https://github.com/1inch/aqua)
- [1inch SwapVM 官方仓库](https://github.com/1inch/swap-vm)
- [BNB Chain JSON-RPC 端点说明](https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/json-rpc-endpoint/)
- [EIP-7702](https://eips.ethereum.org/EIPS/eip-7702)
- [Chainlink BNB/USD feed](https://data.chain.link/bsc/mainnet/crypto-usd/bnb-usd)
