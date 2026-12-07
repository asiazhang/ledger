# ADR-0040: Loadable 异步生命周期深模块

- 状态：已采纳
- 关联：`ADR-0061`、`ADR-0093`、`ADR-0118`、`scripts/check-frontend-structure.ts`

## 决策

1. **零参单入口工厂与永不 reject**：`useLoadable(task, { silent? })` 只暴露单执行方法与只读 `loading` / `error` 状态（无独立 `refresh`、无内部结果缓存）。执行永不 reject——失败时经统一错误归一函数填充 `error` 并返回空值，从类型与机制上消灭未处理 rejection。
2. **错误展示：默认 toast + 可观察 `error`**：默认通过根级注册的唯一 toast sink 弹出提示，同时保留 `error` 供视图自选就地渲染；传 `silent: true` 仅置位 `error` 不弹 toast。策略修改收口模块内单点私有函数，不设外部策略注入。同步设置页收编（`#1397`）显式保留两条行为例外：失败文案降为裸码化错误（不加模块前缀），引导预检走 `silent: true` 就地展示。
3. **后发覆盖先发与在途作废**：竞态序号消费共享包 `@ledger/latest-wins`；支持 `invalidate()` 推进纪元并立即将 `loading` 归 `false`（如搜索清空场景），防止被作废的在途请求把 loading 卡死为 true。
4. **范围边界**：新异步请求默认走 Loadable；刻意吞错的约 9 处 fire-and-forget `.catch(() => {})`、含领域 `lastFetchedKey` 缓存语义的 `usePortfolioTrend`、以及需在途拒重入的账本切换 `switching` 闩锁均不强行收编。

## 备选与否决

- 否决捕获后重抛（fire-and-forget 调用方遗漏 `.catch` 即复活未处理 rejection）、双入口 `run + refresh`、脱离主题上下文的 `createDiscreteApi` 以及扩展重入锁形态。
