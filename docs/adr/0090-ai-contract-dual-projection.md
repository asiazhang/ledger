# ADR-0090: AI 契约双投影与按需模块知识加载

- 状态：已接受（已吸收原 ADR-0110；鉴权已按 ADR-0147 修订；2026-12-19 演进为按能力域双路径按需加载）
- 日期：2026-09-08（合并收敛：2026-12-07；鉴权修订：2026-12-18；按需模块演进：2026-12-19）
- 关联：ADR-0010（幂等写入）、ADR-0038（价格刻度）、ADR-0044（契约装配单一源）、ADR-0050（码化错误契约）、ADR-0147（本地 HTTP API 威胁模型与鉴权）

## 现行决策

1. **统一能力域模块注册表（单一权威）**：知识文档与紧凑契约切片共享同一套业务能力域模块 slug，路由挂载、知识索引文本、契约模块投影与守门测试全部从同一份注册表派生，禁止手写第二份索引。首批 8 个模块为 `core`、`orders`、`lending`、`credit`、`investment`、`investment/convert`、`investment/split`、`investment/dividend`；后续新增业务域（如预算、定时计划、物品、保险、实物资产、储蓄目标、养老规划或查询能力）按同样规则追加模块 slug。
2. **双路径渐进式披露（纯 HTTP API）**：应用内入口提示词保持极简骨架（单一入口，不做 UI 勾选/分 Tab 拼装），仅指向两条并行发现路径，并直接退役旧 `GET /api/v1/import/knowledge*`（消费方为同版本应用 AI 会话，允许相对 `v0.12.0` 做 BREAKING 演进，已在 `CHANGELOG.md` 的 `Unreleased` 下记录 BREAKING 条目）：
   - **知识路径（`text/plain`）**：`GET /api/v1/knowledge` 返回**极简基座 + 紧凑模块索引**（仅保留通用铁律、每行拆解、商户、账户归档只读披露、幂等去重、通用对账与纠错纪律及全量模块触发索引）；其余模块（`orders`、`lending`、`credit`、`investment` 及其三个低频子主题 `convert`/`split`/`dividend` 与未来新域）通过 `GET /api/v1/knowledge/{module}` 按需获取。
   - **契约路径（`application/json`，`ledger-contract-2`）**：唯一权威仍为壳层 `ApiDoc`（utoipa）。`GET /api/v1/openapi.json` 保留完整标准 OpenAPI 投影供调试与外部工具使用；面向 AI 的紧凑方言升级为 `ledger-contract-2`——`GET /api/v1/contract` 仅返模块目录、`core` 端点及共享 schema 的核心字段与描述；`GET /api/v1/contract/{module}` 按增量依赖模式投影（头部 `requires` 声明直接与传递依赖，如顶层模块 `requires: ["core"]`、投资子模块 `requires: ["core", "investment"]`），仅返该模块端点、专属 schema 及对共享写 schema 的扩展字段定义，不重复下发 `core` 基础 schema。
3. **规则下沉与精编边界**：
   - **可拦截约束下沉为 JIT 错误自纠**：后端已能校验拒绝的规则（字段互斥、币种一致性、投资 kind 禁带商户、`fund` 禁传 `market`、`split` 费用/单价约束、`page_size`/`limit` 越界等）移出前置知识正文，改为既有 `ErrorResponse` 的 `code` + 中文 `message` 携带可执行修正指引与相关知识端点指针（暂不扩 schema）。
   - **知识正文仅留反直觉语义与禁令**：保留后端拦不住的判断规则（每行拆解、黑洞账户映射、借贷落 `transfer`、单号与商品名不进 `note`、基金转换禁假卖出、红利再投拆两条、金额分与万分之一元价格刻度、对账 `total` 分页纪律），精编为极简示例、表格与禁令，不与契约双写字段清单。
4. **高层语义端点 / Dry-run 准入原则**：凡需要 > 1KB 拼装规则且高频出错的复杂流程，后续优先评估提供专用语义端点或 `dry_run` 预检以根除提示词负担；具体端点单独排期立项，不阻塞本架构的文档与契约拆分落地。
5. **守门、预算与出处剥离**：对入口提示词、紧凑契约分档切片与 `openapi.json` 建立字节预算守门（消除原 ADR 文本 `24KB / 50KB` 与测试 `31KB / 62KB` 的漂移），锚定常量与当前实测如下：
   - **入口提示词**（`ledger-api.md`）：守门上限 **2048 B**（实测 1523 B）。
   - **紧凑契约**（`ledger-contract-2` 守门上限）：`core` **20 KiB**（20480 B）、`orders` **6 KiB**（6144 B）、`lending` **512 B**、`credit` **2 KiB**（2048 B）、`investment` **11 KiB**（11264 B）、`investment/convert` **2 KiB**（2048 B）、`investment/split` **512 B**、`investment/dividend` **512 B**。
   - **标准 OpenAPI**（`openapi.json`）：守门上限 **62 KiB**（63488 B，实测 61961 B）。
   - **知识正文**（硬预算守门上限 / 实测）：`core`（含动态索引）**6 KiB**（6144 B，实测 5252 B）、`orders` **3 KiB**（3072 B，实测 2221 B）、`lending` **2 KiB**（2048 B，实测 1328 B）、`credit` **1 KiB**（1024 B，实测 643 B）、`investment` **3584 B**（实测 2656 B）、`investment/convert` **3584 B**（实测 2610 B）、`investment/split` **2560 B**（实测 1604 B）、`investment/dividend` **2560 B**（实测 1952 B）。
   - `contract` 投影与知识正文统一剥离 `issue #N` / `spec #N` / `ADR-N` 出处引用并由测试拦截。
6. **门控与鉴权（见 ADR-0147）**：鉴权层（启动期令牌与 Host/Origin 校验）位于锁定门之外，OpenAPI 声明、紧凑契约投影不含；仅契约发现/目录端点在锁定门与启动失败门同路豁免，知识端点保持在锁定门内，避免应用锁定时无效拉取知识正文挤占上下文。

## 备选与否决

- **保留旧 `/api/v1/import/knowledge*` 兼容副本 / 手写第二份紧凑契约**：即写即漂移，直接违反单一权威红线，否决（允许 BREAKING 切换至新端点）。
- **继续全量单包 `/api/v1/contract` 或把所有非投资专项内联进首跳知识（原 ADR-0090 方案）**：在持续新增业务域与 API 知识时会线性撑爆日常记账上下文，否决。
- **知识与契约合并为单端点返回 / `contract/{module}` 自足拷贝共享 schema**：前者混杂 JSON 与大段 markdown 且破坏锁定门豁免分工，后者造成 `Account`/`ErrorResponse` 等基础 schema 重复计费，否决。
- **查询参数 `?section=` 寻址 / 前端 UI 勾选拼装入口提示词**：前者端点不可自发现，后者增加用户复制前的心智负担且每次新域都要改前端，否决。
- **首跳纯目录索引（零业务正文）**：连最简单的日常记账也强制增加一次 HTTP 往返，否决。
- **改用 MCP Server / CLI 作为主要载体**：开发、分发与安全适配成本高且强依赖客户端生态，暂不采纳；维持纯 HTTP API 通用性。
- **扩展 `ErrorResponse` schema 新增 `hint`/`doc` 字段**：现阶段复用既有中文 `message` 即可达成 JIT 引导，零 schema 变更成本更低，暂缓扩字段。
