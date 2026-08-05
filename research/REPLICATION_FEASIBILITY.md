# 复制可行性

## 结论

历史策略只能由 `tx.origin` 持有门槛 NFT 的路径访问，用户普通钱包不满足；策略现已撤销，所以当前不可复制。无 1inch API 可以构造链上调用，但“能构造”不等于“能执行或有利润”。

## 完整执行条件

| 条件 | 已提取值 | 状态 |
|---|---|---|
| maker | `0x3eb1c0efee650708bf8e21283653785aa768e6e5` | 事实 |
| app | `0x111111338c5091e8440b67b168bae16a668ac0de` | 事实 |
| order/strategy hash | `0x1b0b80f392e6c3d5255fcc00d6772fe847e30d8a07f598663e03c1303a54c2a4` | 事实 |
| pair | QQQB `0x2058…efc7` / USDT `0x55d3…7955` | 事实 |
| initial virtual balances | `0.145511826913416336` / `122.089999999999999998` | 事实 |
| remaining balances | 当前均 0，`tokensCount=255` | 四 RPC 事实 |
| maker traits | `1 << 254`，Aqua 余额代替签名 | 事实 |
| receiver | 默认 maker | 事实 |
| signature | 不需要（Aqua-backed） | 事实 |
| nonce | order 中无 nonce | 事实 |
| salt | `0x592ad9e90437be0b` | 事实 |
| deadline | order 中无 deadline；taker 应自行设置短 deadline | 事实/安全要求 |
| taker/resolver | 未绑定具体地址，但 `tx.origin.balanceOf(0x26ff…a468)>0` | 事实 |
| target user's gate balance | 历史创建块与当前均为 0 | archive/current RPC 事实 |
| callbacks | order 无 hooks；direct `transferFrom + Aqua.push` taker flag 可不用自定义 callback | 部署 ABI/源码事实 |
| token approvals | maker 当时批准 Aqua；当前已全部归零。taker direct 模式还需批准 SwapVM | 事实 |
| min output | 由 taker traits threshold 提供；UI 原始 threshold 未给出 | 尚未确认 |
| protocol fees | 1% flat input + 0.1666667% Aqua input fee | 程序事实 |

完整 order bytes 和构造出的 quote/swap calldata 保存在 `data/historical-strategies.jsonl` 与 `data/historical-quote-*.json`。

## 对必答问题的回答

### 1. 普通钱包能否直接调用？

ABI 层面可以；权限层面不可以泛化。没有指定 `msg.sender` 白名单，但程序第一条指令检查 `tx.origin` 的门槛 NFT。用户地址在创建区块余额为 0，历史 quote 已实际回滚。只有持有该 NFT 的 EOA（或以其为 `tx.origin` 的执行路径）才通过这一步。

### 2. 是否需要自己的 taker/executor callback 合约？

部署版 TakerTraits 支持 `useTransferFromAndAquaPush`，可由 EOA 直接批准 SwapVM 后执行，不必部署 callback。若走聚合器/intent/resolver，执行器可承担 token 转移，但仍不能绕过 `tx.origin` 门槛。当前无需也不应部署合约。

### 3. 历史订单是否失效？

是。区块 `113990456` 的 `dock` 日志、两个 raw balance 的 `(0,255)`、`safeBalances` 回滚和 allowance=0 共同证明失效。

### 4. 如何发现新同类订单？

监听 Aqua 的 `Shipped/Docked/Pushed/Pulled`。部署版 Shipped strategy 本身不包含 token 地址，必须把同一交易中紧邻的 Pushed 日志按 strategy hash 关联，才能确定 QQQB/USDT pair；照搬当前 SwapVM 主分支格式会误解码。本项目已经实现该关联、checkpoint、确认数和块哈希重组检查。

### 5. 不用 1inch API 能否构造交易？

能。事件给出完整 strategy bytes，已验证 ABI 给出 `quote/swap`，本地构造 22-byte taker traits、threshold、recipient、deadline 和 exact-in/out 参数即可。本项目从 QQQB ship receipt 重建 calldata，历史 quote 与当前 swap 模拟都未调用 1inch API。

### 6. 会不会被其他机器人抢先？

会。任何满足 NFT 门槛且拥有输入资产/授权的 taker 都可能先成交，Aqua 余额随 pull/push 立刻变化。发送前必须在最新块重新读取、同 calldata 重模拟；公开 mempool 仍存在抢跑与状态竞争风险。私有中继可降低而不能消除风险。

### 7. 报价利润在成交、Gas、滑点后是否为正？

没有证据为正。相关策略的受限历史 quote 是 91.693358332666208661 USDT，对比 100 USDT 买入本金已是 `-8.306641667333791339 USDT`，尚未扣 Gas 和协议成本；用户自身又不满足门槛。111 没有 calldata 或成交哈希，不能进入利润计算。

## 自有流动性的经济归属

外部 taker 吃单时，maker 用自己的 USDT 支付输出并收到 QQQB；所谓有利价格由 maker 承担，不是凭空产生。若 maker 与最终 taker 经济上同属用户，principal 回到同一钱包，净变化只剩协议费、Gas、舍入和滑点。因此评估器把 `maker == taker` 作为硬性无效原因，避免 UI gross output 被误算为外部收益。

## 当前复制判定

```text
active strategy?          NO (docked)
target tx.origin gated?   NO (NFT balance 0)
two-RPC current call?     NO (four-RPC identical revert)
depth?                    0
proven net profit?        NO
```

结论：当前不可复制；当前无正净利润机会。

## 实盘前仍缺少什么

即使未来发现新 strategy，也必须全部满足：

1. 两个独立 RPC 对最新块哈希、code hash、safe balances、allowance、门槛和 quote 一致；
2. 从拟发送地址对**完全相同 swap calldata** 的 `eth_call` 成功；
3. 明确 token transfer tax/rounding，计算最差滑点、协议费、Gas 后仍达 `MIN_NET_PROFIT_USD`；
4. 设置非零 threshold、短 deadline、`MAX_INPUT_USD`、`MAX_GAS_GWEI`；
5. 余额与 allowance 足够，nonce 独占且未重复；
6. 有第二个 archive RPC 重放历史或新订单，而不是依赖单一节点；
7. 用户另行明确授权真实 approve/部署/交易。

本版本无广播器，`EXECUTION_ENABLED=false`，不会签名或发送。
