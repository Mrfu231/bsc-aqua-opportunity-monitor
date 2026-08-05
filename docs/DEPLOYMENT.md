# 运行与服务器策略

## 结论

正式连续监控需要服务器，但当前阶段只需要一台小型 Linux 应用服务器，不需要自建 BSC 全节点。决定速度的优先级是：低延迟且稳定的 RPC、按新区块触发的并行报价、同状态原子模拟，最后才是应用服务器的 CPU。

当前默认 `CONFIRMATIONS=5` 属于审计/研究通道：结果更稳定，适合发现策略和验证历史，但不适合竞争短时价差。上线前应保留该通道，并另建只读快速通道；不能简单把全局确认数改成零后直接交易。

## 第一阶段配置

- 1 台 Linux VPS：2 vCPU、4 GB RAM、40 GB SSD 足以承载只读监控、报价和日志。区域不能凭感觉选择，应分别对候选 RPC 测量 P50/P95 延迟后决定。
- 2 家相互独立的付费 BSC RPC 服务：WebSocket 用于 `newHeads`/日志触发，HTTP 用于同块读取和故障切换；历史研究至少有一个 archive 能力。
- 所有报价请求携带明确的 `blockNumber`；两个 RPC 的区块哈希、输出金额、路由、calldata 和 Gas 证据必须完全一致。
- 启用 NTP、进程自动重启、磁盘日志轮转和外部存活告警。只读阶段服务器不保存私钥。
- 暂不自建 BSC 节点。官方硬件要求远高于本监控进程，维护同步、存储和网络也会分散精力。

## 双通道运行

1. **确认通道**：沿用 5 个确认块，发现 Aqua 策略、校验部署代码、做历史归档和复盘。
2. **快速通道**：订阅新区块头，对 5 个目标代币并行报价；每个候选仍固定在同一块并由两个 RPC 交叉验证。
3. **执行前通道**：用最终准备发送的完整 calldata 做原子 `eth_call`/模拟，重新计算 Gas 和净利润；任何状态变旧、RPC 分歧或模拟失败都丢弃。

服务器降低的是网络抖动和停机时间，不能把静态报价变成可成交利润。跨两笔普通交易的价差会暴露于价格变化、抢跑和第二腿失败；真正启用资金前还需要原子执行器或等价的全交易模拟。

## 上线门槛

1. 本地只读 Pancake 双 RPC 报价连续稳定运行，并记录延迟和分歧率。
2. 在 VPS 上只读运行至少 24 小时，确认 WebSocket 重连、RPC 切换、日志轮转和时间同步。
3. 实现两腿原子执行模拟；`simulation=success` 前候选永远不得进入有效机会。
4. 影子模式持续记录至少 7 天，对比候选报价与下一块实际可成交结果。
5. 只有样本显示扣除 Gas、滑点和失败成本后仍有正期望，才考虑隔离签名器和极小资金。

## 关键监控指标

- `newHead -> 双 RPC 报价完成` 的 P50/P95 延迟；
- RPC 超时率、同块分歧率、落后块数；
- 每代币候选数、原子模拟成功率、候选失效原因；
- 预计净利润与下一块可实现结果的偏差；
- WebSocket 重连次数、进程存活、磁盘和时钟偏差。

## 官方资料

- [BNB Smart Chain 简介与出块/最终性](https://docs.bnbchain.org/bnb-smart-chain/introduction/)
- [BNB Chain JSON-RPC 端点与 WebSocket 建议](https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/json-rpc-endpoint/)
- [BNB Chain 节点最佳实践](https://docs.bnbchain.org/bnb-smart-chain/developers/node_operators/node_best_practices/)
- [BNB Chain Archive Node 要求](https://docs.bnbchain.org/bnb-smart-chain/developers/node_operators/archive_node/)
