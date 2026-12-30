# ADR-0035: 弹层抑制响应式注册表

- 状态：已采纳
- 关联：`ADR-0088`、`scripts/check-nsh-ui-guards.ts`

## 背景

`hasOpenOverlay()` 同时抑制视图切换快捷键与记一笔裸键。历史 DOM 嗅探方案曾因第三方弹窗/下拉节点在关闭后滞留 DOM，反复导致「关闭交互层后全应用快捷键静默永久失效」。

## 决策

1. **显式响应式注册表取代 DOM 推断**：`apps/nsh-ui/src/overlayRegistry.ts` 维护有序 token 栈（`hasOpenOverlay()` 读栈是否非空；`closeTopOverlay()` 按打开/z 序向栈顶发送 `requestClose` 供移动返回键复用）。
2. **统一 `useOverlay` 上报单点收口**：应用内所有会抑制快捷键的弹层/浮层必须经 `apps/nsh-ui/src/components/useOverlay.ts`（或基于它的 `AppDialog` / `AppPopover`）登记独立 token 并在关闭/卸载时清除。任何绕过注册表的交互层，失效模式反转为「当场可见的误触发」，不再静默锁死。

## 备选与否决

- 否决 DOM 可见性嗅探（依赖 selector 集）与全局强改第三方渲染策略（遗漏即静默复发、耦合内部实现）。
