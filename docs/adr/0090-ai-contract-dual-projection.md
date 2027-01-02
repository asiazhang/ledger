# ADR-0090: AI 契约双投影与按需模块知识加载

- 状态：已接受（已吸收原 ADR-0110；鉴权已按 ADR-0147 修订；2026-12-19 演进为按能力域双路径按需加载；2026-12-20 确认开放范围与分批边界；2026-12-29 补注应用内本地 CLI Agent 会话编排层；2026-12-30 退役入口提示词与外部启动期令牌；2026-12-30 增设正交 `SOURCES` 账单来源知识注册表）
- 日期：2026-09-08（合并收敛：2026-12-07；鉴权修订：2026-12-18；按需模块演进：2026-12-19；开放范围扩充：2026-12-20；编排层补注：2026-12-29；外部接入退役：2026-12-30；账单来源知识扩充：2026-12-30）
- 关联：ADR-0010（幂等写入）、ADR-0038（价格刻度）、ADR-0044（契约装配单一源）、ADR-0050（码化错误契约）、ADR-0147（本地 HTTP API 威胁模型与鉴权）、ADR-0158（应用内本地 CLI Agent 对话工作台与服务端写入门控）

## 现行决策

1. **统一能力域模块注册表（单一权威）**：知识文档与紧凑契约切片共享同一套业务能力域模块 slug，路由挂载、知识索引文本、契约模块投影与守门测试全部从同一份注册表派生，禁止手写第二份索引。首批 8 个模块为 `core`、`orders`、`lending`、`credit`、`investment`、`investment/convert`、`investment/split`、`investment/dividend`；后续新增业务域按决策 7 规划追加模块 slug。
2. **双路径渐进式披露（纯 HTTP API）**：内置 CLI Agent 会话通过系统提示词引用环境变量名，直接按两条并行发现路径拉取知识正文与紧凑契约，不再经 UI 分发包含令牌的入口提示词（外部接入已于 2026-12-30 退役），并已退役旧 `GET /api/v1/import/knowledge*`（消费方为同版本应用 AI 会话，允许相对 `v0.12.0` 做 BREAKING 演进，已在 `CHANGELOG.md` 的 `Unreleased` 下记录 BREAKING 条目）：
   - **知识路径（`text/plain`）**：`GET /api/v1/knowledge` 返回**极简基座 + 紧凑模块索引**（仅保留通用铁律、每行拆解、商户、账户归档只读披露、幂等去重、通用对账与纠错纪律及全量模块触发索引）；其余模块（`orders`、`lending`、`credit`、`investment` 及其三个低频子主题 `convert`/`split`/`dividend` 与未来新域）通过 `GET /api/v1/knowledge/{module}` 按需获取。
   - **契约路径（`application/json`，`ledger-contract-2`）**：唯一权威仍为壳层 `ApiDoc`（utoipa）。`GET /api/v1/openapi.json` 保留完整标准 OpenAPI 投影供调试与外部工具使用；面向 AI 的紧凑方言升级为 `ledger-contract-2`——`GET /api/v1/contract` 仅返模块目录、`core` 端点及共享 schema 的核心字段与描述；`GET /api/v1/contract/{module}` 按增量依赖模式投影（头部 `requires` 声明直接与传递依赖，如顶层模块 `requires: ["core"]`、投资子模块 `requires: ["core", "investment"]`），仅返该模块端点、专属 schema 及对共享写 schema 的扩展字段定义，不重复下发 `core` 基础 schema。
3. **规则下沉与精编边界**：
   - **可拦截约束下沉为 JIT 错误自纠**：后端已能校验拒绝的规则（字段互斥、币种一致性、投资 kind 禁带商户、`fund` 禁传 `market`、`split` 费用/单价约束、`page_size`/`limit` 越界等）移出前置知识正文，改为既有 `ErrorResponse` 的 `code` + 中文 `message` 携带可执行修正指引与相关知识端点指针（暂不扩 schema）。
   - **知识正文仅留反直觉语义与禁令**：保留后端拦不住的判断规则（每行拆解、黑洞账户映射、借贷落 `transfer`、单号与商品名不进 `note`、基金转换禁假卖出、红利再投拆两条、金额分与万分之一元价格刻度、对账 `total` 分页纪律），精编为极简示例、表格与禁令，不与契约双写字段清单。
4. **高层语义端点 / Dry-run 准入原则**：凡需要 > 1KB 拼装规则且高频出错的复杂流程，后续优先评估提供专用语义端点或 `dry_run` 预检以根除提示词负担；具体端点单独排期立项，不阻塞本架构的文档与契约拆分落地。
5. **守门、预算与出处剥离**：对紧凑契约分档切片与 `openapi.json` 建立字节预算守门（消除原 ADR 文本 `24KB / 50KB` 与测试 `31KB / 62KB` 的漂移），锚定常量与当前实测如下：
   - **入口提示词**（`ledger-api.md`）：已于 2026-12-30 随外部接入退役移除，不再保留预算守门。
   - **紧凑契约**（`ledger-contract-2` 守门上限 / 实测）：`core` **24 KiB**（24576 B，实测 22927 B）、`orders` **6 KiB**（6144 B，实测 5187 B）、`lending` **512 B**（实测 204 B）、`credit` **2 KiB**（2048 B，实测 1147 B）、`investment` **11 KiB**（11264 B，实测 10171 B）、`investment/convert` **3 KiB**（3072 B，实测 2097 B）、`investment/split` **512 B**（实测 501 B）、`investment/dividend` **512 B**（实测 247 B）、`budget` **4 KiB**（4096 B，实测 2924 B）、`savings-goal` **4 KiB**（4096 B，实测 3247 B）、`insurance` **4 KiB**（4096 B，实测 3398 B）、`physical-asset` **5 KiB**（5120 B，实测 4095 B）、`item` **5 KiB**（5120 B，实测 4207 B）、`pension` **8 KiB**（8192 B，实测 6278 B）。
   - **标准 OpenAPI**（`openapi.json`）：守门上限 **160 KiB**（163840 B，实测 137317 B）。
   - **知识正文**（硬预算守门上限 / 实测）：`core`（含动态索引）**8 KiB**（8192 B，实测 6611 B）、`orders` **3 KiB**（3072 B，实测 1956 B）、`lending` **2 KiB**（2048 B，实测 1293 B）、`credit` **1 KiB**（1024 B，实测 532 B）、`investment` **3584 B**（实测 3293 B）、`investment/convert` **3584 B**（实测 2769 B）、`investment/split` **2560 B**（实测 1592 B）、`investment/dividend` **2560 B**（实测 1816 B）、`budget` **2 KiB**（2048 B，实测 1109 B）、`savings-goal` **2 KiB**（2048 B，实测 1616 B）、`insurance` **2 KiB**（2048 B，实测 987 B）、`physical-asset` **2 KiB**（2048 B，实测 1020 B）、`item` **2 KiB**（2048 B，实测 1425 B）、`pension` **2 KiB**（2048 B，实测 1467 B）。
   - `contract` 投影与知识正文统一剥离 `issue #N` / `spec #N` / `ADR-N` 出处引用并由测试拦截。
6. **门控与鉴权（见 ADR-0147）**：鉴权层（受控内置会话临时令牌与 Host/Origin 校验）位于锁定门之外，OpenAPI 声明、紧凑契约投影不含；仅契约发现/目录端点在锁定门与启动失败门同路豁免，知识端点保持在锁定门内，避免应用锁定时无效拉取知识正文挤占上下文。
7. **开放范围与分批边界（2026-12-20 定稿并落地）**：AI API 定位从「AI 记账 + 数据迁移」扩展至**「AI 记账 + 数据迁移 + 账本规划与档案管理」**，按以下批次与规则开放（词汇表已同步至 `CONTEXT-ai-import.md`）：
   - **已覆盖域补齐**：补齐只读 `base_currency`；账户单查、显式调账与余额缓存体检；分类修改（不含排序）；商户新增、删除与交易引用计数；交易单查、全文检索、订单汇总、`POST /api/v1/transactions/batch` 增加 `dry_run: true`（维持 `batch` 为唯一交易创建入口，走真实写路径并强制事务回滚，事务内禁外网查价与信号发送）、`DELETE /api/v1/transactions/{id}` 改为 `200 OK` 返回 `{ deleted_id, cascaded_sell_ids }`（相对 `v0.12.0` 的 BREAKING 变更，落地时记入 `CHANGELOG.md` 的 `Unreleased`）；投资标的全量列表（允许空 `query`）、单查、修改、删除及投资交易明细（`trade`/`convert`/`split`）单独回读；修复 `create_category_handler` 坏 JSON 未码化错误。
   - **新增能力域模块（统一 kebab-case slug，按需双路径加载并各自配预算）**：
     - **P0**：`budget`（含进度与年度汇总）、`savings-goal`（含进度列表，沿用自动建 `other` 专属账户语义）。
     - **P1**：`insurance`（合并保单与保司，含保单统计）、`physical-asset`、`item`（修订 ADR-0014，保留必绑已有 `expense` 交易不变量，含单件日均成本）。
     - **P2**：`pension`（单例档案、参考收支与缺口测算）。
   - **显式暂不开放**：定时计划（`scheduled`，含 `set_auto_execution_enabled`；保单 `next_charge_date` 与储蓄目标 `linked_plan_pace_monthly` 仍可只读反映桌面端已有计划）、全局看板/报表/`financial_freedom`、投资只读分析（持仓/总览/盈亏/MWR/净值趋势/价格陈旧度）、市场价格与历史汇率读写、外部批量同步触发（`sync_instrument_info` / `sync_exchange_rates`）、跨账本汇总/切换、备份恢复、加密锁、多端同步、数据目录、应用更新、日志、窗口关闭及 `set_base_currency`。
   - **同口径与预算策略**：新增端点复用既有域入口与错误码，不借开放 HTTP 夹带改动既有 IPC 语义；随新域扩充同步上调 `openapi.json` 上限，并在需要时小幅放宽 `core` 契约与动态知识索引预算（不拆碎基础查询能力）。
8. **应用内本地 CLI Agent 会话编排层（ADR-0158）**：纯 HTTP API 与按需双路径契约仍为唯一工具接口，不另建第二套业务工具 schema 或 MCP Server；桌面端新增应用内本地 CLI Agent 会话编排层，经受控会话临时令牌与服务端写入门控复用既有契约、知识端点及决策 7 已开放能力边界。
9. **正交的账单来源知识注册表（`SOURCES`，2026-12-30）**：第三方账单来源（导出路径、AI 抓取方法与安全守则、格式陷阱、跨源主从防重、与已有能力域的映射口径）不引入新 API 端点或 schema，不混入能力域 `MODULES` 与 `/api/v1/contract` 目录；另设单一静态 `SOURCES` 注册表驱动 `GET /api/v1/knowledge/sources`（跨源总纲 + 通用导出安全守则 + 动态来源目录）与 `GET /api/v1/knowledge/sources/{slug}`（单来源正文，含 `alipay`、`weixin`、`jd`、`pdd`、`bank-debit`、`bank-credit`、`investment-common`、`qieman`、`danjuan`、`moomoo`、`boci` 共 11 篇；淘宝订单归属与退款语义内嵌于 `alipay` 与总纲，不虚构独立淘宝导出）。`core` 基座正文与内置 AI 系统提示词各仅留一行入口指针，全部来源知识端点保持在锁定门与启动失败门内、随二进制只读编译分发，且严格区分「客观格式/语义规则」与「须向用户确认的策略选项」；零隐私、禁出处引用、禁本地仓路径与独立字节预算（总纲与含抓取指南源 **6 KiB**，其余源 **4 KiB**）由集成测试守门。相对 `v0.20.0` 为纯新增只读端点。

## 备选与否决

- **保留旧 `/api/v1/import/knowledge*` 兼容副本 / 手写第二份紧凑契约**：即写即漂移，直接违反单一权威红线，否决（允许 BREAKING 切换至新端点）。
- **继续全量单包 `/api/v1/contract` 或把所有非投资专项内联进首跳知识（原 ADR-0090 方案）**：在持续新增业务域与 API 知识时会线性撑爆日常记账上下文，否决。
- **知识与契约合并为单端点返回 / `contract/{module}` 自足拷贝共享 schema**：前者混杂 JSON 与大段 markdown 且破坏锁定门豁免分工，后者造成 `Account`/`ErrorResponse` 等基础 schema 重复计费，否决。
- **查询参数 `?section=` 寻址 / 前端 UI 勾选拼装入口提示词**：前者端点不可自发现，后者增加用户复制前的心智负担且每次新域都要改前端，否决。
- **首跳纯目录索引（零业务正文）**：连最简单的日常记账也强制增加一次 HTTP 往返，否决。
- **改用 MCP Server 替代纯 HTTP API 作为工具载体**：开发、分发与安全适配成本高且易撑爆按需披露字节预算，暂不采纳；维持纯 HTTP API 通用性（应用内本地 CLI Agent 仅作为复用该 HTTP API 的会话编排层，见 ADR-0158）。
- **扩展 `ErrorResponse` schema 新增 `hint`/`doc` 字段**：现阶段复用既有中文 `message` 即可达成 JIT 引导，零 schema 变更成本更低，暂缓扩字段。
