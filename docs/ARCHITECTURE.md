# 架构

## 数据流

```mermaid
flowchart LR
    RPC["BSC RPC pool"] --> CI["Canonical bytecode integrity"]
    RPC --> EM["Aqua event monitor"]
    RPC --> SR["State reader"]
    CI --> DS["JSONL + checkpoint"]
    EM --> DS
    EM --> OD["Deployed-order decoder"]
    OD --> QG["Same-block quote grid"]
    SR --> QG
    QG --> DS
    QG --> EV["Independent cycle evaluator"]
    EXT["External quote adapter"] --> EV
    EV --> SIM["Identical-calldata eth_call"]
    SIM --> DS
    SIM --> GUARD["Execution guard"]
    GUARD --> LOCK["No broadcaster in this release"]
```

## 组件

### RPC pool

`src/rpc.ts` 提供：

- 有超时的 JSON-RPC；
- 端点故障顺序切换；
- 并行 observation；
- 关键值至少两个成功结果且 JSON 一致的 `requireAgreement`。

BNB Chain 官方说明公共主网端点禁用 `eth_getLogs`，所以示例同时包含官方状态 RPC 和第三方日志 RPC。[官方说明](https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/json-rpc-endpoint/)

### 历史交易分析器

`src/analyzer.ts` 获取并保存 transaction、receipt、block、input、logs、相关代码、EIP-1967 slot、Gas 和 `debug_traceTransaction(callTracer)` 尝试。公共节点缺历史 trie/trace 时：

- 交易、receipt、block 与 logs 保持历史原值；
- code/storage 退回 latest，并在研究报告注明限制；
- 内部 batch 树由 ABI calldata 递归解码；
- 不伪造缺失的 trace。

### 部署版 order 解码

`src/deployed-order.ts` 是刻意独立的兼容层。BSC 地址 `0x1111…c0de` 的已验证 ABI 比当前 SwapVM main 更早：

- `quote/swap` 显式接收 `tokenIn/tokenOut`；
- `Order.data` 直接是程序；
- token pair 来自 Aqua ship 的 tokens/Pushed，而不是 Order.data 前 40 字节。

程序按 `[1-byte opcode][1-byte args length][args]` 严格解析，越界立即拒绝。

### 事件监控

`src/aqua-scanner.ts`：

- 按块分段抓取 Aqua Shipped/Docked/Pushed/Pulled；
- 在同一 chunk 内按 strategy hash 关联 Shipped 与初始 Pushed，从而识别 5 个目标代币与 USDT/USDC 锚点组合；
- 只接受官方 canonical Aqua/SwapVM 地址，并在安全区块校验两份运行时代码 hash；
- 保存 `blockNumber/blockHash/logIndex/confirmations/removed`；
- checkpoint 保存已处理块哈希；恢复时哈希不匹配则回退 `confirmations+1` 块；
- RPC 断线时下一端点接管。

生产部署建议把第三方 HTTP 公共 RPC 换成两个独立 WebSocket/archive 服务，并按服务端限制调低 `LOG_CHUNK_SIZE`。

### State reader

`src/aqua.ts` 并行读取：

- Aqua `safeBalances/rawBalances`；
- token allowance；
- decimals/metadata；
- 可通过 RPC observation 检查代码变化。

`tokensCount=255` 被解释为 docked，`safeBalances` 回滚则 active=false。代理监控应对 QQQB beacon 的 `implementation()`、SwapVM/Aqua code hash 和 7702 delegation target 建立基线。

### 主动报价与闭环评估

`src/cli/quote-active.ts` 在单个安全区块为每个 active 目标/锚点策略运行 25/50/100 美元双向 Aqua `eth_call`。调用来源必须通过 `ExecutionAccessProbe`：钱包满足门槛时用钱包地址，否则仅可用已经验证持有门槛代币的 resolver。Aqua 双向结果只写入诊断文件，绝不视为两条独立流动性。

`src/quote-engine.ts` 定义外部报价适配器边界，并要求利润闭环恰好包含一条 Aqua 腿和一条排除 Aqua 的外部腿。两腿必须同块、固定块高、金额首尾严格衔接、具有流动性来源证据、执行模拟成功且成本完整；否则输出明确失效原因。

`src/pancake-quote-provider.ts` 已接入 PancakeSwap Smart Router，范围刻意限制为 V2/V3：

- 从链上发现候选池，不使用可能复用 Aqua 的聚合路由；
- 每次请求明确排除 Aqua，并把实际池地址、路径和流动性来源写入证据；
- 在传输层把全部报价 `eth_call` 强制锁到同一块，规避 SDK multicall 未继续传递 `blockNumber` 的问题；
- 至少两个独立 RPC 的区块哈希、输出、路由、calldata、Gas 和 BNB/USD 成本证据完全一致才接受；
- 输出可执行 calldata，但 `simulation=not-run`，因此当前只会写入 `cycle-candidates.jsonl`，不会成为有效机会或触发广播。

### Opportunity evaluator

`src/evaluator.ts` 保留历史研究机会的输出：时间、块、路径、输入、预期输出、gross、Gas、protocol fee、net、depth、taker restriction、simulation 和失效原因。以下任一项都会拒绝：

- inactive；
- 两 RPC 相同调用未成功；
- 门槛 token 不满足；
- 深度不足；
- 输入超风险限额；
- maker 与 taker 是同一钱包；
- 无法证明 net profit 或未达阈值。

### Simulator

`src/simulator.ts` 从历史 Shipped receipt 取回完整 order，构造部署版 `swap` calldata，并对目标地址做多 RPC `eth_call`。逐端点结果、block、from、to、完整 calldata 和 revert 写入 `data/simulations.jsonl`。任何失败或分歧都不能进入执行队列。

### Execution guard

`src/executor.ts` 只有守卫，没有签名/广播实现。未来广播器也必须在签名前最后一步检查：

- `EXECUTION_ENABLED === true`；
- 显式 `--confirm-live`；
- 私钥仅来自进程环境；
- opportunity valid；
- 最新块同 calldata 模拟成功；
- 余额/授权足够；
- nonce 已独占；
- 状态未过期；
- net profit 达阈值。

## 存储与可恢复性

JSONL 只 append，便于审计；checkpoint 用临时文件加原子 rename。BigInt 序列化为十进制字符串。`data/` 不进入 Git，也不含私钥。

## 已知限制

- 免费 BSC 节点的 archive/trace/log range 能力不一致；当前结论把每个失败保留为 observation，而不是忽略。
- 没有 1inch UI 的原始 111 quote response，无法还原该 UI route。
- 没有成功 swap 哈希；静态 quote 不能替代 transfer-level 成交证明。
- Pancake 独立报价已绑定，但尚未实现两腿原子执行模拟；静态闭环候选不能替代可成交利润。
- 当前项目不会主动 approve、部署或广播。
