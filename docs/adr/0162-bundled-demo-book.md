# ADR-0162: 随包演示账本（Demo Book）——以标记 Book 分发完整快照并排除跨本汇总与后台机制

- 状态：已接受（2027-01-01 修订决策 2：快照落后自动迁移、超前拒绝；2027-01-02 修订决策 2：改为精简按表 SQL 种子 + 迁移链建库）
- 日期：2026-12-30（修订：2027-01-01 / 2027-01-02）
- 关联：ADR-0089（多账本与库外注册表）、ADR-0114（跨账本投资汇总）、ADR-0144（账本指纹与备份归属）、ADR-0157（NSH 单一发布轨）

## 背景

用户希望程序提供演示账本，方便浏览各个模块的效果。本机 `com.zhangheng.ledger`（bundle id）对应数据目录 `~/Library/Application Support/com.zhangheng.ledger/ledger.db`，其中已有一份 AI 生成的完整示例数据，覆盖全部 14 个域与主要界面模块，不含用户真实财务信息，可直接作为演示数据源。仓库此前只有压测数据生成器 `ledger-perf` 与测试夹具，没有面向用户的示例账本功能。

## 决策

1. **形态**：演示账本是一个真实、可切换的 **Book**（ADR-0089），不新增 UI 只读预览模式，不改数据库 schema、不加 `book_id`；一目录一库，各模块天然可用，用户可自由读写。
2. **随包精简 SQL 种子**：仓库内不再提交整库二进制快照（`.db.gz` 每次迁移净增 ~2 MB 且不可 delta 压缩、易混入网上同步缓存），改为在 `ext/ledger-native/assets/demo_seed/*.sql` 按表存放带显式列名的纯数据 `INSERT` 语句（不含 DDL、不存 `fx_rate_history` / `exchange_rates` / `app_settings` / `sync_*` / `account_balance_cache` / 迁移自带的 `currencies` 与 `insurers`，并剔除 `price_history` / `market_prices` 中的 `sina` / `tencent` / `ecb` / `eastmoney` 网上同步快照，仅保留 `manual` 离线兜底序列与由其推导的 `market_prices`）。`ext/ledger-native/build.rs` 在编译期将 `demo_seed/*.sql` 打包 gzip 压入 `OUT_DIR/demo_seed.sql.gz` 并以 `include_bytes!` 嵌入二进制。用户显式创建或重置演示账本时，先用现有迁移链（`init_db`）建到最新 schema，再于临时库内关闭外键、单事务导入种子 SQL、清空 `V046` 触发器产生的 `sync_dirty`/`sync_row_stamps`、调用 `ledger_accounts::balance::refresh_account_balances` 重算全部账户余额缓存并做 `PRAGMA foreign_key_check`，通过后原子落盘至 `books/<uuid>/ledger.db`。运行时不访问开发机路径。
3. **注册表标记与三处排除**：`data_location.json` 的 book 条目新增向后兼容的可选 `kind: "demo"`（老条目缺省视为普通本，不升 `version`）；按标记而非展示名识别演示本，最多存在一本。在以下三处排除演示本：
   - `CrossBookInvestmentSummary`（ADR-0114 唯一跨本例外）遍历时跳过 `kind == "demo"`，避免演示投资数据污染真实净资产与财务自由度；
   - 自动备份调度与同步触发在活动本为演示本时不启动，避免产生垃圾备份与同步 `sync_dirty` / `row_sync` v3 噪声。
   演示本内部各模块仍按普通本完整读写。
4. **入口与生命周期**：Book 侧栏与设置页提供显式「创建演示账本」入口，不在启动时自动创建或切换活动指针；空账本时仅作引导提示。「重置演示账本」支持在演示账本处于非活动态或当前活动态时直接执行：活动态下先释放 agent 会话、于临时库准备并校验新库后再经 `placeholder_db` 释放旧连接、原子替换 `books/<uuid>/ledger.db` 并原地重开连接池与刷新前端，保留 Book id 与展示名，不产生孤儿目录（若种子构建失败则不触碰旧连接）。演示本可改名、可移除（移除只摘登记、不删库文件，ADR-0089），移除后可重新创建。
5. **文档落点**：本 ADR 记录决策与取舍；词汇表「演示账本（Demo Book）」词条已随实现补入 `docs/contexts/CONTEXT-reference-settings.md`。

## 备选与否决

- **UI 只读预览模式**：不动注册表，但需为每个模块造独立数据源与只读态，覆盖面与维护成本高，且无法体验记账等写入流程，否决。
- **运行期克隆用户当前活动账本**：仓库不含任何数据，但只对已有数据的本机用户有效，新用户与空账本看不到效果，且会复制真实财务数据，否决。
- **按日期截断交易、精简行情/汇率历史、清空缓存或补齐空子表**：能缩小包体，但余额缓存、持仓批次与报表需整体重算，易失自洽；完整快照体量可接受，故原样分发，否决裁剪。
- **不加标记、演示本等同普通本**：零改动，但演示投资数据并入真实跨本净资产（ADR-0114），自动备份与同步流产生噪声，否决。
- **按展示名识别演示本**：用户改名即失效，否决。
- **只读锁演示本**：需跨 38 张表与全部写入接缝加只读守卫，侵入大，否决。

## 后果

- **随包文本 SQL 种子**：仓库历史由 ~15 MB 二进制 blob 降至 <1 MB 可读 SQL，每次改单表数据（如 `items`）仅产生数 KB diff；新增可空/带默认值列迁移时无需重新提交演示库；`scripts/check-demo-snapshot.ts` 在内存 SQLite 上对当前迁移链执行全量导入、外键、完整性与「零网上同步缓存」守门；如需从外部源库刷新种子，运行 `bun scripts/generate-demo-book.ts --source <ledger.db>`。
- 注册表新增字段属加法变更，旧版本客户端会忽略 `kind`，从而不具备演示本排除保护；跨版本共存期间需注意。
