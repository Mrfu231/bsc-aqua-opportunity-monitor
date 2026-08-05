# 历史交易分析

受限执行：链上只能证明存在带门槛 NFT 的静态报价，不能证明“100 美元买入、111 美元卖出”曾可由用户成交；已复现的受限报价是 91.693358332666208661 USDT，当前策略已失效。

## 1. 证据口径

本报告把结果分为三类：

- **事实**：原始 RPC transaction/receipt/log/code/`eth_call`，或已验证源代码直接证明；
- **高可信推断**：由多项事实共同支持，但缺少最终成交交易或完整历史 trace；
- **尚未确认**：缺少交易哈希、archive trace 或独立历史状态源，不能当结论使用。

所有原始结果保存在 `data/raw/<tx>/`、`data/research-state.json`、`data/historical-quote-*.json` 与 `data/simulations.jsonl`。交易浏览器链接仅便于人工核对，计算均来自 RPC。

## 2. 地址身份

| 地址 | 链上类型/用途 | 证据与结论 |
|---|---|---|
| `0x3eb1…e6e5` | EIP-7702 委托 EOA / 用户账户 | 四 RPC 的 `eth_getCode` 都是 `0xef0100e40c…6fa4`。EIP-7702 规定 `0xef0100 || address` 是 EOA delegation indicator，因此不是 QQQB、池子或协议合约。[规范](https://eips.ethereum.org/EIPS/eip-7702) |
| `0xe40c…6fa4` | 上述账户委托实现 | 由 23 字节 delegation code 直接解析。顶层 selector `0x3f707e6b` 解为 `execute((address,uint256,bytes)[])`。|
| `0x2058…efc7` | QQQB BeaconProxy | 四 RPC 元数据：name=`Invesqo QQQ`、symbol=`QQQB`、decimals=`18`。代理内嵌 beacon `0x156d…93a3`，四 RPC 查询其 `implementation()` 均返回 `0xcfed…4e46`。[BscScan](https://bscscan.com/address/0x205812cdbed920aff76c6580abd681a46d11efc7#code) |
| `0x1111…a90a` | Aqua | `ship/dock/pull/push/rawBalances/safeBalances`。[已验证地址](https://bscscan.com/address/0x1111113ccf1426a8e30e2bff5e005d929bf6a90a#code)、[官方源码](https://github.com/1inch/aqua/blob/main/src/Aqua.sol) |
| `0x1111…c0de` | 部署版 AquaSwapVMRouter | 暴露带显式 `tokenIn/tokenOut` 的 `quote/swap`；其 ABI 早于当前 GitHub 主分支。[已验证地址](https://bscscan.com/address/0x111111338c5091e8440b67b168bae16a668ac0de#code)、[官方项目](https://github.com/1inch/swap-vm) |
| `0x26ff…a468` | 门槛 NFT (`KycNFT`) | 程序第一条指令对 `IERC20(token).balanceOf(tx.origin)>0` 做检查。[控制指令源码](https://github.com/1inch/swap-vm/blob/main/src/instructions/Controls.sol) |

## 3. 用户提供的交易不是 QQQB

**事实。** [交易 `0xa07d…b195`](https://bscscan.com/tx/0xa07ded7478462dbd197b723d058158c00d52591e33734967fcf5ba23bee2b195)，区块 `113402253`，UTC `2026-08-01 13:32:12`：

- `from == to == 0x3eb1…e6e5`；顶层为委托账户的 batch `execute`；
- 子调用 1：1INCH token `approve(Aqua, uint256.max)`；
- 子调用 2：Aqua `ship(SwapVM, strategy, [1INCH, USDT], [206.530795621248931072, 20.339999999999999999])`；
- strategy hash `0xee95…d6f1`；
- receipt 只有 Approval、Shipped、两个 Pushed（虚拟余额）和账户事件，**没有 ERC-20 Transfer，也没有 QQQB 地址**；
- Gas `126551 × 75,000,000 wei = 0.000009491325 BNB`。同区块 Chainlink BNB/USD 为 `$578.48881`，约 `$0.00549`。[BNB/USD feed](https://data.chain.link/bsc/mainnet/crypto-usd/bnb-usd)

因此，把该哈希当作 QQQB 的“111 美元卖出交易”是错误前提。

## 4. 真正的 QQQB 时间线

### 4.1 买入

**事实。** [交易 `0xbc0f…2eba`](https://bscscan.com/tx/0xbc0f5c9a50843bbcc499329e975efd0f324b259bf29982f34218427c81ce2eba)，区块 `113385339`，UTC `2026-08-01 11:25:18`：

- 调用 1inch Aggregation Router V6 `0x1111…2a65`，selector `0x07ed2379`；
- 用户 ERC-20 净变化：`-100.000000000000000000 USDT`、`+0.145515987257200499 QQQB`；
- 中间池 `0xBA8d…c05d` 发出 `0.145515987257200500 QQQB`，执行器到路由及路由到用户的末位相差 1 wei，是路径舍入；QQQB 自定义事件中 requested/effective 值一致，未见 fee-on-transfer 税；
- QQQB 和 USDT 都是 18 decimals，不存在 decimals 错读；
- Gas `319226 × 69,513,999 wei = 0.000022190675844774 BNB`。同区块 Chainlink BNB/USD `$579.65698`，约 `$0.01286`。

### 4.2 创建自有 QQQB/USDT 策略

**事实。** [交易 `0x049c…f841`](https://bscscan.com/tx/0x049c204fa864fa87ff2a2370c380147084162083ff360086919951185988f841)，区块 `113385825`，UTC `2026-08-01 11:28:57`：

1. QQQB `approve(Aqua, max)`；
2. USDT `approve(Aqua, max)`；
3. Aqua `ship`，strategy hash `0x1b0b80f392e6c3d5255fcc00d6772fe847e30d8a07f598663e03c1303a54c2a4`。

maker 和 receiver 都是用户地址。初始虚拟余额：

- `0.145511826913416336 QQQB`；
- `122.089999999999999998 USDT`。

`ship` 没有 Transfer，故真实代币仍在 maker 钱包；Aqua 官方说明其只记虚拟余额，只有成交时 `pull/push` 才移动代币。[Aqua 官方说明](https://github.com/1inch/aqua)

VM 程序逐字节格式是 `[opcode][argsLength][args]`，[SwapVM 官方说明](https://github.com/1inch/swap-vm)。部署版程序解码如下：

| opcode | 指令 | 参数 |
|---:|---|---|
| 33 | `onlyTxOriginTokenBalanceNonZero` | `tx.origin` 必须持有 `0x26ff…a468` |
| 28 | Aqua input protocol fee | 0.1666667%，收款 `0x8063…614a` |
| 18 | XYC concentrated curve | sqrt bounds 对应约 `553.9655949–830.9483924 USDT/QQQB` |
| 21 | flat input fee | 1% |
| 17 | XYC swap | 常数乘积终端指令 |
| 20 | salt | `0x592ad9e90437be0b` |

没有 deadline、指定 taker、resolver 地址、receiver override 或 maker/taker callback。Aqua flag 取代 maker 签名。

### 4.3 撤销

**事实。** [交易 `0xc884…2b43`](https://bscscan.com/tx/0xc88409ff480273473c540cd981d62d8fa7696d74909b79022f2068e63f912b43)，区块 `113990456`，UTC `2026-08-04 15:04:38`：

- batch 依次 `dock` 1INCH 策略和 QQQB 策略；
- 随后把 1INCH、USDT、QQQB 对 Aqua 的 allowance 全部设为 0；
- receipt 含两个 Docked、三个 Approval(0)，没有 Transfer。

archive RPC 在撤单前一块读到 QQQB/USDT 虚拟余额仍精确等于创建值。因为 Aqua 源码只允许成交 `pull/push` 改变这些余额，这是**没有净成交变化的强证据**；但只有一个公开 archive RPC 保留该历史状态，故“从未发生过任何先成交后完全反向成交”仍属于高可信推断，而非数学上排除。

## 5. “111 USDT”复核

### 5.1 已证明

- 没有提供也没有发现一笔将用户 QQQB 卖成 111 USDT 的交易哈希。
- 在策略创建区块，用用户地址作为 `from/tx.origin` 调部署版 `quote`，archive RPC 回滚 `TxOriginTokenBalanceIsZero(user, 0x26ff…a468)`；同区块 NFT `balanceOf(user)=0`。
- 用链上可验证持有该 NFT 的 `0x70e5…120b` 作为 `from`，BlastAPI 与 1RPC 两个独立 RPC 对同一 calldata 一致返回：
  - amountIn `0.145515987257200499 QQQB`
  - amountOut `91.693358332666208661 USDT`
  - strategy hash `0x1b0b…c2a4`
- 这是 `quote()` 静态计算，不会检查全部真实转账/授权结果，更不是已成交输出。

### 5.2 高可信推断

若外部合格 taker 真正成交，USDT 输出由 maker `0x3eb1…e6e5` 的钱包经 Aqua `pull` 支付，taker 的 QQQB 经 `push` 进入 maker；没有发现奖励池或补贴合约。0.1666667% 输入协议费会由 maker 的 Aqua 输入余额付给 fee recipient，1% flat fee改变曲线计算。

若 maker 与最终经济所有者还是同一用户，QQQB 和 USDT 主体只是在“用户 → 路由/执行器 → 用户”间循环，不能把自己支付给自己的 USDT 计作利润；只会留下协议费、Gas、舍入和潜在滑点损失。

### 5.3 尚未确认

- 1inch UI 当时显示 111 的原始 quote response、时间、完整 route 与 calldata 未提供，因此不能证明 UI 使用了哪个订单或是否过期。
- 公共 BSC RPC 不提供该历史交易的 callTracer；`debug_traceTransaction` 结果已逐端点保存为失败证据。内部调用树由不可歧义的 batch calldata 与 receipt logs 重建，但不是节点 trace。
- 没有成功的 `swap` 交易，故不能证明历史静态 quote 的最终 transfer/allowance 路径可完成。

结论：111 是**未证实的 UI 报价现象**，不是链上利润；可复现的相关受限报价只有 91.693358332666208661 USDT。

## 6. 当前状态（读取时块 `114023623` 附近）

**四 RPC 一致事实：**

- `rawBalances(QQQB)=(0,255)`；
- `rawBalances(USDT)=(0,255)`；
- `safeBalances` 全部以 `SafeBalancesForTokenNotInActiveStrategy` 回滚；
- QQQB/USDT allowance 至 Aqua 都是 0；
- 用户 KYC NFT balance 是 0；
- 完全相同的 `swap` calldata 在四 RPC 全部回滚；
- 当前机会评估输出：depth=0、simulation=reverted、valid=false。

因此当前无法复制，也不存在已证明的正净利润机会。
