# ADR-0108: TransactionKind / InstrumentType 闭集单一化——共享 `closed_set!` 宏同体派生，DB CHECK 测试期互核兜底

- 状态：已接受（含 #1071 码化参数收口与 #1072 同族扫描结论）
- 日期：2026-09-11
- 作者：Ledger 项目
- 关联：#1022 / #1071 / #1072；ADR-0050（错误码化）；ADR-0056 / ADR-0111（基础设施住址与白名单）；ADR-0084（≥2 重复才收编）；ADR-0087（断言强度）；ADR-0102（`write_op_set!` 宏模式先例）

## 背景

`TransactionKind`（9 变体）与 `InstrumentType`（5 变体）此前各维护四五份独立表示：`enum` 本体、手抄定长 `ALL`、`as_str` / `Display`、`parse` / `FromStr`、serde `rename_all` 及 DB `CHECK` 约束。与 ADR-0102 的 `WriteOp`（`ALL` 仅测试消费）不同，此处的 `ALL` 直接服务生产消费方（OpenAPI `enum_values`、SQL 聚合表达式生成），漏登完全静默并直达用户可见契约；`InstrumentType` 还存在 `Display`/`FromStr` 与 `serde(rename_all = "snake_case")` 双字符串面无守门的风险。

## 决策

1. **共享宏 `closed_set!` 同体派生**：吃 `(变体 => 字面量)` 清单与 `err_label`、`err_code`（#1071 增设为必填参数），同体展开五产物：`enum` 本体（透传 derive 与文档）、`ALL`、`as_str`、`parse`（#1071 起返回 `AppError::codedp` 稳定码，合法值清单从同一批字面量同源拼接）、`Display`。每个字面量只写一次，「漏登 `ALL` / 漏写匹配臂 / 双面漂移」在构造期不可表达。
2. **域自有接缝保持手写**：`serde`（骑行 `as_str`/`parse`）、`FromSql`/`ToSql` 与 `utoipa::PartialSchema` 留给各域手写，本身不含第二份字面量；遵循 ADR-0084 原则，待第三处消费出现再评估是否纳入宏产物。
3. **宏住址落基础设施层**：因两域共享，宏定义于基础设施独立模块（区别于 `write_op_set!` 单域就地形态）并经 `pub(crate) use` 导出、登记结构守门白名单。
4. **`ALL` 保持定长数组**：用 `[$name; [$( $name::$variant ),*].len()]`（避开不稳定的 `${count}`），既有 `.map()` / `.into_iter()` 生产消费方零适配。
5. **`InstrumentType` 对齐形态**：移除 `rename_all = "snake_case"` derive（5 变体全单词，wire 形状逐字不变），`serde` 改骑行 `as_str`/`parse`，`FromStr` 收口为 `parse`；未知值报错统一追加「（合法值: …）」后缀。
6. **DB CHECK 冻结副本由测试互核兜底**：各新增一道测试从运行库 `sqlite_master` 读回实际应用的 schema（遵循 ADR-0087），顺序敏感地断言 `CHECK(<col> IN (...))` 字面量集 == `ALL` 的 `as_str` 集；V017 视图的度量语义子集冻结，不纳入全等互核。
7. **验收判据对准契约不变量**：既有 OpenAPI 契约测试（枚举表达式逐字符断言）零改全绿即证明契约形状零漂移。

## 理由

- 构造性保证优于测试期检测：宏清单即本体，消除第二份事实源，后续新增变体只需宏清单加一行 + 穷尽 `match` 语义臂。
- `err_code` 设为必填而非可选参数（#1071），防止第三枚举接入时沿用裸 `AppError::Invalid`；`params` 只传未知值与宏同源拼接的合法清单，清单不重复抄进前后端码表。

## 代价

1. 引入仓库第二个自定义声明宏，跨宏展开的 rustdoc 链接与调试略依赖展开检查；`FromStr` 退役使测试层 4 处 `.parse()` 迁至 `InstrumentType::parse`。
2. `serde`/`FromSql` 仍靠类型扁平化包装 `parse`，仅透传 `message` 而不透传 `code`/`params`（与 `account.type-unknown` 现状一致，按构造点码化口径验收）。

## 替代方案（防重提）

- **测试互核作主机制**：仅能检测不能消灭双面维护义务，作保守备选否决。
- **维持现状 / 保留 `rename_all` + 测试断言同形**：仍保留多份事实源且 `ALL` 漏登静默触及生产契约，否决。
- **引入 `strum` derive**：增加依赖族、`ALL` 退化为迭代器且报错模板定制受限，延续 ADR-0102 否决。
- **与 `write_op_set!` 合一**：`WriteOp` 为 ident-only + `stringify!`，强行合一会污染宏接口并破坏其单域局部性，否决。

## 后果与同族收口证据

- 负向验证（#1022）：在宏清单加入临时变体即在业务穷尽 `match` 报编译红、补臂后 V002 CHECK 互核测试报红；删除任一宏产物即 `E0599` 编译红；既有契约测试零改通过。
- #1071 为本宏补齐必填 `err_code`（`transaction.kind-unknown` / `instrument.type-unknown`），并触发同族 `AppError::Invalid` 全仓扫描（#1072）：另 8 个用户可达条件转为码化错误（其中 `db.integrity-check-failed` 归 `db.*` 而非 `boot.*`，因启动/备份/同步三域共用且仅 `boot.schema-drift` 走恢复优先）；仅剩两处保留裸 `Invalid`——周期表内部不一致 Defense Arm（同一条件已归 `scheduled-plan.recurrence-unknown`）与 JSON 解析器英文技术错误原文（归程序性输入格式错误）。
