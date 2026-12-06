# ADR-0118: 前端 pnpm workspace 拆包——深模块成包裁定、ui-kit 边界与守门规则⑦

- 状态：已接受（spec #1148 子票 #1157 grilling 定稿，全部包与守门已落地；#2205 退役各包 `package.json` `"//"` 说明键并并入独有边界裁定）
- 日期：2026-09-14
- 作者：Ledger 项目
- 关联：spec #1148；方法参照 ADR-0112；ADR-0083（Bun 守门）、ADR-0050（错误本地化）、ADR-0035（弹层注册表）、ADR-0030/0094（`TransactionFilter`）、ADR-0040（`Loadable`）、ADR-0041（`ScheduledPlanList`）、ADR-0045（`TransactionModalState`）、ADR-0058（`FieldError`）、ADR-0072（`ModalIntent`）、ADR-0077（`RowContextMenu`）、ADR-0088（`WindowTier`）、ADR-0093（样式方案）

## 背景

spec #1148 将前端单包拆分为 pnpm workspace 私有包：先抽底层共享包（`@ledger/types` / `@ledger/i18n` / `@ledger/storage` / `@ledger/test-support` / `@ledger/money` / `@ledger/theme` / `@ledger/api` / `@ledger/latest-wins` 等），再裁定深模块与通用组件是否成包。

与 Rust 不同，TypeScript 类型系统不强制包边界，强制手段依赖三层分工：pnpm 严格 `node_modules` 管解析、每包 `tsconfig` 管检查范围、`scripts/check-frontend-structure.ts` 管方向表、深导入禁令与成员登记。

## 决策

### 1. 成包判据：对壳零依赖

前端包只允许依赖 vue 生态（`vue` / `naive-ui` / `@vanilla-extract` 等）与已登记 `@ledger/*` 包；严禁依赖壳（`src/`）内任何目录（stores / components / composables / views / utils）。依赖壳内状态（如 pinia store）的深模块天然不成包。

### 2. `@ledger/utils` 全量成包，`errors.ts` 随 utils

原 `src/utils/` 零上行违规的 20 个文件一次性全量成包为 `@ledger/utils`，不留半迁双轨状态（双导入形态的认知与守门成本高于一次搬迁）；`@/utils/` 不再可达。`errors.ts` 虽消费 `@ledger/i18n`（`utils → i18n`），但它是错误域工具而非翻译机制，`@ledger/i18n` 保持纯翻译职责。

### 3. 粒度：每深模块一包

源码直出小包无构建链、固定成本低，且方向表粒度即边界知识，因此深模块不合并为杂烩包（与后端「每域一 crate」同构），分别成包：`@ledger/utils`、`@ledger/window-tier`、`@ledger/modal-intent`、`@ledger/row-context-menu`、`@ledger/loadable`、`@ledger/field-errors`、`@ledger/transaction-modal-state`、`@ledger/scheduled-plan-list`、`@ledger/ui-kit`。

### 4. 深模块逐项裁定

| 候选 | 裁定 | 依据 |
| --- | --- | --- |
| `TransactionFilter`（ADR-0030/0094） | **留壳 + 规则⑦守门**（白名单 = `src/views`） | 依赖壳内交易页会话 pinia store，判据 1 排除；仅交易页与报表页消费 |
| `Loadable`（ADR-0040） | **成包** `@ledger/loadable` | 仅依赖 vue + `utils` + `latest-wins`（toast sink 见决策 6） |
| `ModalIntent`（ADR-0072） | **成包** `@ledger/modal-intent` | 仅依赖 vue |
| `TransactionModalState`（ADR-0045） | **成包** `@ledger/transaction-modal-state` | 依赖 `modal-intent` + `api` + `i18n` + `utils`，满足判据 1 |
| `RowContextMenu`（ADR-0077） | **成包** `@ledger/row-context-menu` | 仅依赖 vue；不接弹层注册表禁令随包保留 |
| `FieldError` / `useFieldErrors`（ADR-0058） | **成包** `@ledger/field-errors` | 依赖 vue + `utils` |
| `ScheduledPlanList`（ADR-0041） | **成包** `@ledger/scheduled-plan-list` | 依赖 `loadable` + `api` + `i18n` + `utils`；不引用组件与弹层注册表禁令保留 |
| `useWindowTier`（ADR-0088） | **成包** `@ledger/window-tier` | 见决策 5 |
| `viewResetRegistry`（ADR-0061/0094） | **留壳**按域落位 | 消费面全在壳，零包消费者，成包无边界收益 |

### 5. `@ledger/ui-kit` 成员闭集与 `@ledger/window-tier` 构建期契约

- **`@ledger/ui-kit` 成员闭集**（不得自行增删）：`App*` 封装 8 件（`DatePicker` / `Drawer` / `Dropdown` / `Modal` / `Popconfirm` / `Popover` / `Select` / `TreeSelect`）+ overlay 单例族（`overlayRegistry` + `useOverlayReporting`，8 件封装均依赖之、拆开即割裂自然族；壳内 composable 只单向消费）+ 通用件 4 项（`AppDangerConfirmModal`、`PinyinSelect`、`NoteCopyButton`、`app-modal.css.ts`）；其余域/应用专属组件（如 `CreateFab`）留壳按域归位；
- **`@ledger/window-tier` 构建期契约**：断点常量全仓唯一收口于包内，`vite.config.ts` 构建期按包内源码路径提取（收口漂移 fail-loud），CSS 媒体查询经构建期占位符替换消费同值。

### 6. 模块级单例通则：随包 ESM 模块级持有

`Loadable` 的 toast sink、overlay 注册表等模块级单例随包 ESM 模块级持有（同 `@ledger/api` 的 `globalBusy` 先例），包对外只暴露注册接口由壳导入接线，不引入 DI 框架。

### 7. 不成包者的守门：规则⑦深模块边界登记表

留壳深模块由 `scripts/check-frontend-structure.ts` 规则⑦登记 `{ 模块文件 → 允许消费方白名单 }` 闭集（首批唯一条目 `useTransactionFilter → src/views`），配登记表全等断言 + 违规即红 + 删登记项即红夹具，作为包外「目录级边界知识」唯一事实源。

### 8. 包边界独有裁定（#2205 自 `package.json` `"//"` 键并入）

- **`@ledger/money`**：持金额隐私模式响应式开关；启动水合与持久化归应用设置 store，包不反向依赖 stores；
- **`@ledger/latest-wins`**：前端异步竞态裁决「竞态纪元」唯一实现与合法住址（token 制 `begin` / `observe` / `invalidate` + `isStale`）；过期后处置归各消费点组合层，不入本包；
- **`@ledger/loadable`**：竞态序号经 `@ledger/latest-wins` 消费而不自持；ESM 持有 toast sink 单例并只暴露 `registerToastSink`；
- **`@ledger/test-support`**：toast sink 假件唯一定义点（复位函数接收被测包注册接口以保单向）；`invoke` 接缝的参考数据预热经 `registerReferenceRefresher` 注入，不反向依赖应用壳。

### 9. 交付序

按依赖拓扑分层逐包独立交付与验证（先 `utils` / 零依赖包与规则⑦，再中间包与 `ui-kit`，最后组合包与壳内按域归位）。

## 后果

- 依赖方向由 pnpm、tsconfig 与结构守门（含规则⑦）三层强制；`@ledger/types` 保持唯一零依赖底层包，`utils → i18n` 为基础层单向边；
- 机械跨包改写由既有测试原样跑绿兜底等价性；机制术语不进 `docs/contexts/`（领域语义词条仍留词汇表）。
