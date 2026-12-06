# ADR-0071: 派生缓存归域——余额与净资产口径迁出基础设施（修订 ADR-0059 §5）

- 状态：已接受（推翻 ADR-0059 §5；后续演进：#1088 / #1090 经注册点反转消除了全部生产态 infra→域 与 `transaction → accounts` 边，#1591 将 `INFRA_DOMAIN_ALLOWED_EDGES` 判定载体收口为 `Cargo.toml` dev-dep 声明面）
- 日期：2026-09-04
- 作者：Ledger 项目
- 关联：spec #518；ADR-0059 §5（被修订对象）、ADR-0056（三层与守门）、ADR-0067（派生缓存契约）、ADR-0020 / ADR-0064（净资产三腿口径）、ADR-0111 / ADR-0112（后续分层与 crate 边界）

## 背景

#404 账户域归位时，余额与净资产缓存留驻基础设施 `db/`，ADR-0059 §5 曾将其认许为「基础设施消费域类型」的合法例外。V017 上线后代价显性化：

- **口径散布**：净资产五字段在 `db/net_worth`、`dashboard/model`、`dashboard/mod` 三处重复定义（ADR-0064 加实物资产第三腿时三处齐改）；
- **热区耦合与自认欠账**：余额与净资产处于 V017 热区，且模块内自带「归位时随迁」注释，确认计算逻辑须跨三层跳四五个文件。

架构评审（2026-09-04）将归域列为首项，本 ADR 按纪律显式翻案留痕。

## 决策

### 1. 翻案声明与文档同步

推翻 ADR-0059 §5 两项判定：①「余额计算引擎留驻基础设施单点」；②「结构守门只禁依赖壳方向」。ADR-0059 正文不重写，仅在状态区加修订指针。

### 2. 余额口径迁入账户域

余额计算引擎整块迁入账户域（`accounts::balance` / `ledger-accounts`），统一承接口径表达式消费（`transaction::amount::account_flow_expr`）、整体重算、余额清单读取与实时权威计算。对外语义及 ADR-0067 契约（写路径同事务整体重算、禁止增量加减、缓存缺失报码化错误不静默回退）一字不动。

### 3. 净资产缓存收敛仪表盘域

删除冗余的 `CachedNetWorth` 结构体及桥接 `From` 转换，`DashboardOverview` 成为净资产构成五字段的唯一定义；指纹推导、读探针与缓存回填迁入仪表盘域（`dashboard::net_worth` / `ledger-dashboard`），IPC/HTTP/信号契约零变化。

### 4. 基础设施退回零业务语义

基础设施 `db` 区只保留连接、迁移、通用查询、路径与性能追踪，两缓存 SQL 随域走。**不建「通用缓存行管道」**——两个消费者不构成公共抽象（同 ADR-0059 §2 先例）。

### 5. `transaction` ↔ `accounts` 回边演进（#1090 反转收口）

- **初始迁移**：`transaction` 写路径调 `accounts::balance` 刷新，形成 `transaction ⇄ accounts` 显式横向互依（`accounts::balance` 反向消费 `transaction::amount`）；
- **#1090 / #1092 反转收口**：随 workspace crate 拆分（ADR-0112 决策 5），`transaction::write_effects` 改为定义余额刷新注册点，由账户域 `install_balance_refresh_hook` 注册实现、壳层启动接线；`transaction → accounts` 直接引用与 `funding → accounts` 的 `AccountType` 只读认许边均消除。`ledger-transaction` 对 `ledger-accounts` 实现编译期零依赖，仅保留 `accounts → transaction` 单向依赖；ADR-0067 同事务整体重算语义与未注册码化错误回滚不变。

### 6. 结构守门：从 infra→域源码扫描到 dev-dep 认许台账

- **初始扩展与勘误（#538）**：新增基础设施对域引用的源码扫描，掩码注释字符串后 fail-loud。初稿漏数既有 `db::after_commit → backup` 置脏边，#538 裁决建 `INFRA_DOMAIN_ALLOWED_EDGES` 认许台账逐条留痕，台账外引用一律红；
- **crate 边界下的演进（#1088 / #1111 / #1591）**：#1088 将 `after_commit → backup` 反转为 `db::AfterCommitHook` 注册点后，生产态 infra→域 认许边归零；#1591 因 cargo 依赖图已编译期拒绝跨 crate 生产反向引用，将跨 crate 源码扫描退役给编译期与 `CRATES` 方向核对，**保留 `INFRA_DOMAIN_ALLOWED_EDGES` 改为核对 `Cargo.toml` 声明面**，专门看守基础设施 crate `dev-dependencies` 测试建库环（cargo 对 dev-dep 环放行的盲区）与同 crate 内禁边文本扫描（ADR-0111）。

### 7. 词汇表不动

`NetWorth` 词条保留在投资域词汇表（投资账户排除规则属投资域语义）；仪表盘域承载读模型结构与缓存 SQL，各司其职。

## 备选与否决

- **维持现状（ADR-0059 允许边）**：自认欠账 + 三处定义前科随热区持续放大成本；
- **只收敛净资产结构、不动余额住址**：未解决余额引擎归属与欠账；
- **基础设施建「通用缓存行管道」**：仅两个使用点，缺第三消费者，过早抽象；
- **刷新接缝留基础设施半步走**：余额口径仍劈两半，违背归域目标；
- **独立「余额域」**：单模块立域过重，余额本属账户域；
- **NetWorth 词条迁仪表盘词汇表**：口径边界讨论天然属投资域，不应随缓存实现迁移。

## 影响与验收

- 余额逻辑集中于 `accounts::balance`、净资产逻辑集中于 `dashboard::net_worth`，新增净资产构成腿只需改动单一结构体；
- 基础设施业务语义归零并由守门锁死；schema、迁移、IPC/HTTP 契约、OpenAPI 与测试断言零改动全绿（V017 回填测试留迁移、缓存行为测试留交易域）。
