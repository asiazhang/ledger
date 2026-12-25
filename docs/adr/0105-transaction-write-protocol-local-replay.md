# ADR-0105: 交易写入协议——`create`/`update` 单正文、编排事务与窄投资接缝

- 状态：已接受（已吸收原 ADR-0033 与原 ADR-0013 核心设计）
- 日期：2026-09-11（合并收敛：2026-12-07）
- 关联：ADR-0011（Writer 接缝与度量矩阵）、ADR-0016（连接层默认置脏）、ADR-0091（同步重放与 `ParkedOp`）、ADR-0097（删除级联）、ADR-0099（转换）、ADR-0112（依赖方向）、ADR-0152（贷款独立域与确定性腿 ID）

## 现行决策

1. **三编排入口与穷尽薄 `match`（原 ADR-0013 / 0033）**：对外暴露 `create` / `update` / `delete` 三入口，`plan` / `apply` / `revert` 收为私有步骤；按 9 种静态闭集 `TransactionKind` 做穷尽 `match` 分派（**不做 trait 注册表**），投资域出口收窄为 `prepare` / `apply` / `revert` / `release_for_delete`（不反向依赖交易域）。
2. **`create` / `update` 单正文协议 + `Local | Replay` 形态闭集**：将 `create` 与 `update` 写入契约各自收为单正文协议函数（含 kind 守卫与禁止进/出 `convert` / `split` / `dividend`），通过与 `delete` 共用的 `Local | Replay` 枚举参数承载四项差异（计划装配、id 来源、op 发射与存活校验）。**有意保持存活校验不对称**：`Replay` 查账户 `is_deleted=0` 落 `ParkedOp`（不自动复活已删行），`Local` 不查（前端守住，不在重构中静默改变既有行为）。
3. **事务所有权归协议本体（嵌套感知 `ensure_transaction`，原 ADR-0033）**：`create` / `update` 协议自持 `ensure_transaction`（autocommit 时自启事务，已在批量导入或余额调整外层事务中则并入，整体成败回滚；**不用 `SAVEPOINT`** 以免改写整批回滚语义，中间失败由测试侧 `RAISE(ABORT)` 触发器验证）。
4. **直调 Writer 的两处合法例外（原 ADR-0033；修订登记 `loan` 域）**：定时引擎期次状态机（`processing` CAS → `insert_row` → 回填）与贷款域确定性腿 ID（`ledger-loan`，见 ADR-0152 决策 5，#2604 规划收敛于单模块 `legs`）无法切入三入口，登记为直调 `writer::insert_row_with_id` 的合法例外；前者包入 `hold_transaction`（#220 裁决升级前遗留 `processing` 期次不救援），后者由贷款写路径包入 `ensure_transaction`。

## 备选与否决

- **Trait 注册表 / 两态泛化 trait**：8–9 种静态闭集与二值 `Local|Replay` 下无第三方扩展点，trait 间接层徒增仪式与调用形状依赖（违 ADR-0087），否决。
- **合并 `create`/`update` 为单函数加分支 / 保留双份正文或仅抽守卫**：前者使差异流程分支翻倍，后者保留核心痛点，否决。
- **让定时引擎切入三编排入口 / `SAVEPOINT`**：分别为单状态机造多余回调钩子或破坏批量导入整批回滚，否决。
