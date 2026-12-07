# ADR-0118: 前端 Workspace Package 拆分与深模块边界

- 状态：已采纳
- 关联：`ADR-0087`、`ADR-0143`、`ADR-0145`、`scripts/check-frontend-structure.ts`、`scripts/check-ui-guards.ts`

## 背景与决定

1. **零反向依赖（Zero Shell Dep）**：所有 `packages/@ledger/*` workspace 包严禁导入壳层（`src/`）任何代码，保持 `1-package-per-module` 粒度；前端工具与基础原语不再回流壳层目录。
2. **壳内深模块边界（规则 ⑦ `DEEP_MODULE_BOUNDARIES`）**：暂留壳层内部的深模块（如 `useTransactionFilter`）通过入口白名单守门，外部消费者禁止绕过门面直连内部实现。
3. **`@ledger/ui-kit` 封闭集与交互层注册**：`ui-kit` 仅收口 `App*` 8 个交互容器、`overlayRegistry` 与 4 个基础通用原语，不膨胀为业务组件库。任何新增强抑制快捷键的交互层形态必须补齐 `App*` 封装并接入 `overlayRegistry`。
4. **`@ledger/window-tier` 与 ESM 单例**：响应式断点在构建期从唯一来源提取，消除 CSS 与 JS 断点漂移；各 `@ledger/*` 包保持标准 ESM 模块单例语义。
5. **`#2205` 包边界约束（迁自包配置）**：`@ledger/money`、`@ledger/latest-wins`、`@ledger/loadable` 与 `@ledger/test-support` 维持独立包入口与测试配置边界，避免与壳层 Vitest 全局 mock 互相污染；`@ledger/test-support` 仅供测试文件导入，生产代码禁止依赖。

## 备选与否决

- 否决继续留在壳层内仅靠目录命名约定隔离、以及将所有公共 UI 全部塞入 `ui-kit` 的宽包方案，前者缺乏机器守门约束，后者会模糊基础原语与业务组件边界。
