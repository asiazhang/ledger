# 钱路径测试有效性定向抽测执行报告（issue #2291）

- 执行日期：2026-12-19；分支 `implement-issue-2291`（基线 `origin/main` @ `51e9e3d8`）。
- 工具：`cargo-mutants 27.1.0`（本机 `~/.cargo/bin/cargo-mutants`），Rust `cargo 1.100.0`，16 核 Linux（主机同期存在其他 worktree 编译负载）。
- 边界声明：严格遵循 ADR-0087 决策 4，**不新增 CI 定时变异流水线、不恢复前端变异测试、不设全仓行覆盖率阈值门、不修改 ADR-0087 正文**。本文仅作为本地按需定向抽测的执行记录与复跑节奏基线。

## 1. 四批汇总表

| Crate（钱路径主题） | 目标文件 / 过滤 | 总数 | 被击杀 | 存活 | 超时 | 不可行 | 原始存活率 `missed/(caught+missed)` | 首轮耗时 | 处置（补测击杀 / 评估后不补测 / 豁免 / 未豁免不可达） |
|---|---|---|---|---|---|---|---|---|---|
| `ledger-accounts`（余额缓存重算与不变量） | `balance.rs` + `core.rs`（`audit_balance_cache\|adjust_account_balance\|write_update`） | 83 | 69 | 10 | 0 | 4 | 12.7%（10/79） | 20m42s（15m26s + 5m16s） | 7 / 2 / 1 / 0 |
| `ledger-transaction`（写入接缝、Amount 口径） | `seams/balance.rs` + `amount/{kind,base_currency,measure,convert}.rs` + `write/{batch,writer}.rs` | 179 | 120 | 22 | 0 | 37 | 15.5%（22/142） | 36m04s（1m19s + 34m45s） | 14 / 4 / 4 / 0 |
| `ledger-investment`（FIFO、已实现盈亏、MWR/XIRR、份额调整） | `lots.rs` + `split.rs` + `trade.rs`（卖出/成本）+ `mwr.rs`（XIRR/累计收益） | 217 | 190 | 21 | 0 | 6 | 10.0%（21/211） | 42m35s（15m27s + 27m08s） | 7 / 1 / 12 / 1 |
| `ledger-sync-engine`（重放与合并语义） | `engine.rs` + `parked.rs` + `envelope.rs` + `checkpoint.rs` | 142 | 109 | 12 | 0 | 21 | 9.9%（12/121） | 29m15s | 7 / 0 / 5 / 0 |
| **合计** | — | **621** | **488** | **65** | **0** | **68** | **11.8%（65/553）** | **128m36s** | **35 / 7 / 22 / 1** |

- 复验与评审精简：首轮补测复验中 42 条真缺口均已转为 caught；经 PR #2449 评审精简后，移除 4 条偏文案/白盒/跨 crate 重复测试（对应 7 条变异体如实改标「评估后不补测」，**未**写入 `src-tauri/.cargo/mutants.toml` 凑数豁免）。现行终态为：**35 条保留补测击杀、7 条评估后不补测、22 条等价变异体收口至 `src-tauri/.cargo/mutants.toml`、1 条不可达变异体（`split.rs:81`）因与已击杀第 108 行形态文本完全相同且豁免规则禁含行号，刻意不登记过宽豁免并留本文记录**。
- 真实业务缺陷：抽测过程中**未发现生产代码真实缺陷**（保留的 35 条可杀存活均为断言或场景缺口；其中 `accounts` 的 `now_iso_millis` 毫秒戳格式、`transaction` 的 `currency_unchanged` 换币种重校验、`investment` 的尾批残差闭合与 `fee == gross_proceeds` 边界、`sync-engine` 的 `bootstrap_apply` 明文灌密文拒绝均属高价值防御补强）。

## 2. 执行策略与实测耗时依据

为兼顾 ADR-0087 决策 4（不静默跳过 `crates/` 成员）与本地单批耗时可控，采用两段式执行策略：

1. **全量探针对比（实测）**：
   - 直接对基础 crate `ledger-transaction/src/seams/balance.rs`（4 个变异体）跑 `cargo mutants --in-place --workspace --test-workspace=true -p ledger-transaction -f crates/transaction/src/seams/balance.rs -o <scratch> -- --lib`：每次变异触发 `cargo test --no-run --verbose --workspace` 重编 `tauri_app_lib` 等 20+ 下游包，实测单变异构建 **64s**（外加运行测试与并发争用，前 2 个变异即超 288s，遂中止并还原工作区）。
   - 同 4 个变异体改用 `cargo mutants --in-place --workspace --test-package ledger-transaction -p ledger-transaction -f crates/transaction/src/seams/balance.rs -o <scratch> -- --lib`：全批 **79s**（基线 22s build + 2s test，单变异 ~14s），提速约 **4–5 倍**，且仍显式携带 `--workspace -p <pkg>`。
2. **两段式抽测**：
   - 段 1：按 crate 显式传 `--in-place --workspace --test-package <pkg> -p <pkg> -f <高风险文件> -- --lib`（单批耗时 5–35 分钟，零超时）。
   - 段 2：对疑似跨 crate 伪存活项（`ledger-accounts` 中被 `ledger-transaction` 消费的 `compute_balance`、`refresh_all_account_balances`、`audit_balance_cache`）额外执行 `--workspace --test-workspace=true` 复验；补测后的存活集合再以定向 `-F` 回归复验确认全击杀。
3. **输出目录隔离**：`mutants.out` 未在 `.gitignore` 中，全部运行显式传 `-o <scratch>/<batch>`，工作区零临时残留。
4. **并行度说明**：`--in-place` 与 `--jobs` 在 `cargo-mutants` 中互斥（沿 `#1917` 先例保持 `--in-place` 复用已预热 `src-tauri/target` 增量缓存及仓库根外夹具）。

## 3. 逐批实际命令（逐字记录）

### 3.1 `ledger-transaction` 速度探针（`seams/balance.rs`）

- 慢速对照（手动中止于第 3 个变异体，未入汇总表）：
  ```sh
  cd src-tauri && time cargo mutants --in-place --workspace --test-workspace=true -p ledger-transaction -f crates/transaction/src/seams/balance.rs -o "$SCRATCH/probe-tx-balance" -- --lib
  ```
- 段 1 完成命令（`4 total: 3 caught, 0 missed, 0 timeout, 1 unviable`，`1m19s`）：
  ```sh
  cd src-tauri && time cargo mutants --in-place --workspace --test-package ledger-transaction -p ledger-transaction -f crates/transaction/src/seams/balance.rs -o "$SCRATCH/probe-tx-balance-fast" -- --lib
  ```

### 3.2 `ledger-accounts`

- `balance.rs` 首轮（`62 total: 55 caught, 4 missed, 0 timeout, 3 unviable`，`15m26s`）：
  ```sh
  cd src-tauri && time cargo mutants --in-place --workspace --test-package ledger-accounts -p ledger-accounts -f crates/accounts/src/balance.rs -o "$SCRATCH/accounts-balance" -- --lib
  ```
- `core.rs` 首轮（`21 total: 14 caught, 6 missed, 0 timeout, 1 unviable`，`5m16s`）：
  ```sh
  cd src-tauri && time cargo mutants --in-place --workspace --test-package ledger-accounts -p ledger-accounts -f crates/accounts/src/core.rs -F "audit_balance_cache|adjust_account_balance|write_update" -o "$SCRATCH/accounts-core" -- --lib
  ```
- 跨 crate 复验（`8 total: 5 caught, 0 missed, 2 timeout, 1 unviable`，`6m33s`；2 条 timeout 系 20s 自动预算在并发编译负载下触发，`core.rs:483` 与 `balance.rs:218` 已被 `ledger-transaction` 跨 crate 击杀）：
  ```sh
  cd src-tauri && time cargo mutants --in-place --workspace --test-workspace=true -p ledger-accounts -f crates/accounts/src/balance.rs -f crates/accounts/src/core.rs -F "replace \+ with - in compute_balance|refresh_all_account_balances|audit_balance_cache" -o "$SCRATCH/accounts-ws-verify" -- --lib
  ```
- 补测后复验（`12 total: 12 caught, 0 missed`，`3m32s`，commit `85f678f0`）：
  ```sh
  cd src-tauri && cargo test -p ledger-accounts --lib --quiet && time cargo mutants --in-place --workspace --test-package ledger-accounts -p ledger-accounts -f crates/accounts/src/balance.rs -f crates/accounts/src/core.rs -F "now_iso_millis|refresh_all_account_balances|replace \+ with - in compute_balance|replace \|\| with && in write_update|match guard code != &existing\.currency_code with true|replace != with == in audit_balance_cache|delete ! in audit_balance_cache|replace > with >= in adjust_account_balance" -o "$SCRATCH/accounts-verify-killed" -- --lib
  ```

### 3.3 `ledger-transaction`

- 核心路径首轮（`175 total: 117 caught, 22 missed, 0 timeout, 36 unviable`，`34m45s`）：
  ```sh
  cd src-tauri && time cargo mutants --in-place --workspace --test-package ledger-transaction -p ledger-transaction -f crates/transaction/src/amount/kind.rs -f crates/transaction/src/amount/base_currency.rs -f crates/transaction/src/amount/measure.rs -f crates/transaction/src/amount/convert.rs -f crates/transaction/src/write/batch.rs -f crates/transaction/src/write/writer.rs -o "$SCRATCH/transaction-core" -- --lib
  ```
- 补测后复验（`26 total: 25 caught, 0 missed, 1 unviable`，`5m23s`，commit `6d9f4e3c`）：
  ```sh
  cd src-tauri && cargo fmt --all && cargo test -p ledger-transaction --lib --quiet && time cargo mutants --in-place --workspace --test-package ledger-transaction -p ledger-transaction -f crates/transaction/src/amount/convert.rs -f crates/transaction/src/amount/measure.rs -f crates/transaction/src/write/batch.rs -f crates/transaction/src/write/writer.rs -F "try_convert_to_native_current|delete match arm TransferSide::Funding in coefficient|delete match arm 1 in funding_item_flow_expr|delete ! in funding_item_flow_expr|contributing_kinds_sql|TransactionBatch::run|replace == with != in normalize|delete ! in normalize|validate_policy_active" -o "$SCRATCH/transaction-verify-killed" -- --lib
  ```

### 3.4 `ledger-investment`

- `lots.rs` + `split.rs` 首轮（`78 total: 67 caught, 6 missed, 0 timeout, 5 unviable`，`15m27s`）：
  ```sh
  cd src-tauri && time cargo mutants --in-place --workspace --test-package ledger-investment -p ledger-investment -f crates/investment/src/lots.rs -f crates/investment/src/split.rs -o "$SCRATCH/investment-lots-split" -- --lib
  ```
- `trade.rs`（卖出/成本）+ `mwr.rs`（XIRR/累计收益）首轮（`139 total: 123 caught, 15 missed, 0 timeout, 1 unviable`，`27m08s`）：
  ```sh
  cd src-tauri && time cargo mutants --in-place --workspace --test-package ledger-investment -p ledger-investment -f crates/investment/src/trade.rs -f crates/investment/src/mwr.rs -F "prepare_sell|write_sell_side_effects|derived_out_price_cents|ConvertPlan::carried_cost_cents|in xirr$|cumulative_profit|cumulative_invested|cumulative_rate|aggregate_cumulative_rate|rate_of" -o "$SCRATCH/investment-trade-mwr" -- --lib
  ```
- 补测后复验（`15 total: 15 caught, 0 missed`，`2m51s`）：
  ```sh
  cd src-tauri && cargo fmt --all && cargo test -p ledger-investment --lib --quiet && time cargo mutants --in-place --workspace --test-package ledger-investment -p ledger-investment -f crates/investment/src/lots.rs -f crates/investment/src/split.rs -f crates/investment/src/trade.rs -f crates/investment/src/mwr.rs -F "replace < with <= in plan$|delete - in plan_restatement|replace - with \+ in plan_restatement|replace - with / in plan_restatement|replace < with <= in plan_restatement|replace > with == in prepare_sell|replace > with >= in prepare_sell|replace > with == in xirr|replace < with (>|<=) in xirr|replace > with (<|>=) in xirr|replace \|\| with && in xirr|replace < with <= in PairFlows::cumulative_invested" -o "$SCRATCH/investment-verify-killed" -- --lib
  ```
- `split.rs` 第 81/108 行撤除过宽豁免后单验（`2 total: 1 caught, 1 missed`，`34s`，commit `dc8a714f`）：
  ```sh
  cd src-tauri && cargo mutants --in-place --workspace --test-package ledger-investment -p ledger-investment -f crates/investment/src/split.rs -F "replace < with <= in plan_restatement" -o "$SCRATCH/investment-split-108-verify" -- --lib
  ```

### 3.5 `ledger-sync-engine`

- 核心路径首轮（`142 total: 109 caught, 12 missed, 0 timeout, 21 unviable`，`29m15s`）：
  ```sh
  cd src-tauri && time cargo mutants --in-place --workspace --test-package ledger-sync-engine -p ledger-sync-engine -f crates/sync-engine/src/engine.rs -f crates/sync-engine/src/parked.rs -f crates/sync-engine/src/envelope.rs -f crates/sync-engine/src/checkpoint.rs -o "$SCRATCH/sync-engine-core" -- --lib
  ```
- 补测后复验（`11 total: 10 caught, 0 missed, 1 unviable`，`2m16s`，commit `bc6f03ec`）：
  ```sh
  cd src-tauri && cargo test -p ledger-sync-engine --lib --quiet && time cargo mutants --in-place --workspace --test-package ledger-sync-engine -p ledger-sync-engine -f crates/sync-engine/src/checkpoint.rs -f crates/sync-engine/src/envelope.rs -f crates/sync-engine/src/parked.rs -F "replace > with < in rebuild_main_from_snapshot|bootstrap_apply|replace < with <= in open|replace \+ with - in open|replace is_empty -> Result<bool> with Ok\(true\)" -o "$SCRATCH/sync-engine-verify-killed" -- --lib
  ```

## 4. 全部 65 条存活变异体处置清单

### 4.1 `ledger-accounts`（10 条 → 7 补测击杀 + 2 跨 crate 已有覆盖 + 1 豁免；初版 commit `85f678f0`，精简删去重复 `audit_balance_cache` 用例）

| 存活变异体 | 处置 | 说明 / 测试名 |
|---|---|---|
| `balance.rs:84:52: replace + with - in compute_balance` | 补测击杀 | `compute_balance_includes_funding_item_flow`（域单测补齐出资分解腿） |
| `balance.rs:185:5: replace now_iso_millis -> String with String::new()` | 补测击杀 | `refresh_account_balances_writes_rfc3339_millis_timestamp`（全仓唯一守护 `dashboard/src/net_worth.rs:19` 无 `version`/`count` 判别分量的 `account_balance_cache.updated_at` 毫秒 RFC3339 UTC 契约） |
| `balance.rs:185:5: replace now_iso_millis -> String with "xyzzy".into()` | 补测击杀 | 同上 |
| `balance.rs:218:5: replace refresh_all_account_balances -> Result<()> with Ok(())` | 补测击杀 | 同上（跨 crate 亦被 `ledger-transaction` 击杀） |
| `core.rs:262:9: replace \|\| with && in write_update` | 补测击杀 | `update_account_rejects_any_single_credit_term_on_non_credit_account` |
| `core.rs:263:9: replace \|\| with && in write_update` | 补测击杀 | 同上 |
| `core.rs:285:27: replace match guard code != &existing.currency_code with true in write_update` | 补测击杀 | `update_account_allows_unchanged_currency_when_transactions_exist` |
| `core.rs:435:52: replace > with >= in adjust_account_balance` | 豁免（等价） | 前置已对 `delta == 0` 返回 `account.balance-no-change`，到达此处 `delta` 恒非零 |
| `core.rs:483:19: replace != with == in audit_balance_cache` | 评估后不补测（跨 crate 已有覆盖） | 已由 `crates/transaction/src/write/tests/balance_cache.rs` 的 `audit_polluted_cache_reports_then_repairs` 完整覆盖漂移与缺行检测、修复及复检，初版重复单测已删除 |
| `core.rs:492:20: delete ! in audit_balance_cache` | 评估后不补测（跨 crate 已有覆盖） | 同上 |

### 4.2 `ledger-transaction`（22 条 → 14 补测击杀 + 4 评估后不补测 + 4 豁免；初版 commit `6d9f4e3c`，精简删去 2 项白盒测试）

| 存活变异体 | 处置 | 说明 / 测试名 |
|---|---|---|
| `amount/convert.rs:171:5` `try_convert_to_native_current` 返回 `Ok(None)` / `Ok(Some(0))` / `Ok(Some(1))` / `Ok(Some(-1))`（4 条） | 补测击杀 | `try_convert_to_native_current_covers_same_forward_missing_and_invalid_rate` |
| `amount/convert.rs:172:22: replace == with != in try_convert_to_native_current` | 补测击杀 | 同上 |
| `amount/convert.rs:176:42: replace * with +` / `/` in `try_convert_to_native_current`（2 条） | 补测击杀 | 同上 |
| `amount/measure.rs:27:21: delete match arm TransferSide::Funding in coefficient` | 评估后不补测（白盒防御矩阵） | `write/funding.rs:17` 的 `validate_funding_account` 已在写接缝拒绝除 `Buy`/`Sell` 外所有类型的 `funding_account_id`；非投资 kind 不可达，初版 `funding_side_coefficient_is_zero_for_non_investment_kinds` 已删除（不入豁免） |
| `amount/measure.rs:33:17: delete match arm TransferSide::Funding in coefficient` | 评估后不补测（白盒防御矩阵） | 同上 |
| `amount/measure.rs:167:13: delete match arm 1 in funding_item_flow_expr` | 补测击杀 | `compute_balance_includes_funding_item_flow`（accounts 端到端：收入出资腿 +500 与支出出资腿 −1200 合计；原白盒 `funding_item_flow_expr_handles_positive_and_negative_kinds` 已于 #2479 删除改为端到端覆盖） |
| `amount/measure.rs:175:8: delete ! in funding_item_flow_expr` | 补测击杀 | 同上 |
| `amount/measure.rs:230:5: replace contributing_kinds_sql -> String` `""` / `"xyzzy"`（2 条） | 评估后不补测（白盒 SQL 拼装） | 仅验证字符串拼装与数组一致；`contributing_kinds_follow_matrix` 已锁矩阵，`reports`/`budget`/`policy` 查询测试直接执行该 SQL；初版 `contributing_kinds_sql_matches_contributing_kinds` 已删除（不入豁免） |
| `write/batch.rs:70:32: replace += with -=` / `*=` in `TransactionBatch::run`（2 条） | 豁免（等价） | `failed` 仅流入 `tracing::info!` 摘要日志，不影响 `BatchOutcome`、提交或落库 |
| `write/batch.rs:92:32: replace += with -=` / `*=` in `TransactionBatch::run`（2 条） | 豁免（等价） | 同上 |
| `write/writer.rs:130:69: replace == with != in normalize` | 补测击杀 | `normalize_validates_policy_active_and_reuses_unchanged_policy` |
| `write/writer.rs:131:20: delete ! in normalize` | 补测击杀 | 同上 |
| `write/writer.rs:146:34: replace == with != in normalize` | 补测击杀 | `normalize_revalidates_funding_items_when_currency_changes` |
| `write/writer.rs:250:5: replace validate_policy_active -> Result<()> with Ok(())` | 补测击杀 | `normalize_validates_policy_active_and_reuses_unchanged_policy` |
| `write/writer.rs:259:12: delete ! in validate_policy_active` | 补测击杀 | 同上 |

### 4.3 `ledger-investment`（21 条 → 7 补测击杀 + 1 评估后不补测 + 12 豁免 + 1 不可达未豁免；初版 commit `dc8a714f`，精简删去 1 项文案参数测试）

| 存活变异体 | 处置 | 说明 / 测试名 |
|---|---|---|
| `lots.rs:73:44: replace < with <= in plan` | 补测击杀 | `sell_quantity_at_epsilon_boundary_succeeds` |
| `split.rs:81:14: replace < with <= in plan_restatement` | 不可达（未豁免） | 上游 `prepare_split` 已调用 `require_nonzero_split_quantity` 拦截 `delta == 0.0`；因与第 108 行形态文本完全相同且 `mutants.toml` 禁含行号，刻意不入豁免以防误豁免第 108 行 |
| `split.rs:84:13: delete - in plan_restatement` | 评估后不补测（低价值文案） | 仅影响报错文案与参数符号；初版 `split_shrink_error_reports_positive_shrink_quantity` 已删除（不入豁免） |
| `split.rs:102:27: replace - with +` / `/` in `plan_restatement`（2 条） | 补测击杀 | `split_multi_lot_closes_rounding_residual_on_last_lot`（`3333` / `3334` 尾批闭合） |
| `split.rs:108:40: replace < with <= in plan_restatement` | 补测击杀 | 同上（已撤除过宽豁免并单独复验击杀） |
| `trade.rs:312:22: replace > with ==` / `>=` in `prepare_sell`（2 条） | 补测击杀 | `sell_fee_boundary_allows_equal_and_rejects_exceeding_proceeds` |
| `mwr.rs:41:30: replace > with == in xirr` | 补测击杀 | `xirr_matches_hand_computed_rates` 新增「借入还款」正开局现金流用例 |
| `mwr.rs:17:50`（`< -> >`、`<=`）、`18:50`（`> -> <`、`>=`）、`19:24/36`（`\|\| -> &&`）（6 条） | 豁免（等价） | 前置已过滤 `cf != 0.0`，且同号流亦会被后续 `(f_lo > 0.0) == (f_hi > 0.0)` 拒绝 |
| `mwr.rs:41:14`（`> -> >=`）、`41:30`（`> -> >=`）、`53:19/35`（`> -> >=`）（4 条） | 豁免（等价） | 前置已对 `f_lo/f_hi/f_mid == 0.0` 提前返回，比较时恒非零 |
| `mwr.rs:46:22: replace \|\| with && in xirr` | 豁免（等价） | `mid` 精度耗尽早退，改为 `&&` 仅跑完固定 200 次迭代并收敛至相同中点 |
| `mwr.rs:447:39: replace < with <= in PairFlows::cumulative_invested` | 豁免（等价） | `cf == 0.0` 时额外累加 `-0.0` 不改变 `f64` 求和 |

### 4.4 `ledger-sync-engine`（12 条 → 7 补测击杀 + 5 豁免，commit `bc6f03ec`）

（`engine.rs` 39 个变异体实现 **0 存活**。）

| 存活变异体 | 处置 | 说明 / 测试名 |
|---|---|---|
| `checkpoint.rs:259:23: replace > with < in rebuild_main_from_snapshot` | 补测击杀 | `bootstrap_from_checkpoint_rejects_snapshot_with_fk_violation` |
| `checkpoint.rs:285:13/286:13: delete match arm "index" / "trigger" in drop_statements`（2 条） | 豁免（等价） | `DROP TABLE` 会级联移除依附的 index/trigger，重建后库态无差异 |
| `checkpoint.rs:388:16: replace > with == / < / >= in truncate_stream_before`（3 条） | 豁免（等价） | 仅控制 `tracing::info!` 日志输出，不影响返回值或截断结果 |
| `checkpoint.rs:495:23: replace && with \|\| in bootstrap_apply` | 补测击杀 | `bootstrap_apply_rejects_plaintext_checkpoint_into_encrypted_local_db` 与 `bootstrap_apply_reencrypts_plaintext_local_db_from_encrypted_checkpoint` |
| `checkpoint.rs:503:15: delete ! in bootstrap_apply` | 补测击杀 | `bootstrap_apply_rejects_plaintext_checkpoint_into_encrypted_local_db` |
| `checkpoint.rs:509:41: delete ! in bootstrap_apply` | 补测击杀 | `bootstrap_apply_reencrypts_plaintext_local_db_from_encrypted_checkpoint` |
| `envelope.rs:98:23: replace < with <= in open` | 补测击杀 | `empty_payload_round_trips_and_one_byte_short_is_corrupt` |
| `envelope.rs:98:36: replace + with - in open` | 补测击杀 | 同上 |
| `parked.rs:59:5: replace is_empty -> Result<bool> with Ok(true)` | 补测击杀 | `bootstrap_preflight_rejects_non_empty_parked_ops` |

## 5. 后续复跑节奏建议

基于实测单变异成本（单 crate 增量 ~10–14s/个，跨全仓 `--test-workspace=true` ~64s/个）与本次检出分布，建议：

1. **触发式（高性价比，推荐常态）**：
   - 仅当 PR 触及以下文件且存在语义改动时，本地对改动 diff 或对应单文件跑一次定向 `cargo mutants --in-place --workspace --test-package <pkg> -p <pkg> -f <file>`（1–10 分钟内完成）：
     - `crates/accounts/src/{balance,core}.rs`（余额缓存、币种锁、信用字段校验、审计修复）
     - `crates/transaction/src/amount/{convert,measure}.rs`、`write/{writer,protocol,funding_items}.rs`（汇率折算、金额符号矩阵、出资分解校验）
     - `crates/investment/src/{lots,split,trade,mwr,unwind}.rs`（FIFO、份额调整、卖出手续费/成本、XIRR）
     - `crates/sync-engine/src/{engine,checkpoint,envelope,parked}.rs`（重放顺序、检查点引导、信封边界）
2. **版本周期抽测（每季度或每 1–2 个大版本前）**：
   - 本轮未覆盖的次高风险文件可作下次轮转池：`transaction/src/write/protocol.rs`（51）、`transaction/src/write/funding_items.rs`（24）、`transaction/src/seams/investment.rs`（20）、`investment/src/unwind.rs`（25）、`investment/src/reports.rs`（97）、`sync-engine/src/channel.rs`（130）、`sync-engine/src/registry.rs`（116）。
   - 单批建议控制在 **60–150 个变异体**（15–30 分钟），避免长时间独占编译缓存。
3. **跨 crate 复验纪律**：
   - 若段 1 存活项属于被下游 crate 消费的公共函数，**先用 `rg` 查下游调用点，再仅对该存活项子集跑 `--workspace --test-workspace=true` 复验**，避免误补重复测试或误登记豁免；在主机高负载下可显式传 `--minimum-test-timeout 60` 防自动预算误报 timeout。
