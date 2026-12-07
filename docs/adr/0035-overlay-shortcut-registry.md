# ADR-0035: 弹层抑制响应式注册表

- 状态：已采纳
- 关联：`ADR-0088`、`ADR-0118`、`scripts/check-ui-guards.ts`

## 背景

`hasOpenOverlay()` 同时抑制视图切换快捷键与记一笔裸键。历史 DOM 嗅探方案先后两次因第三方组件渲染细节翻车（Naive UI `NModal` 的 `VLazyTeleport` 以及 `NSelect` 默认 `displayDirective: 'show'` 导致菜单首次打开后永久滞留 DOM），症状均是「关闭下拉/弹窗后全应用快捷键静默永久失效」。

## 决策

1. **显式响应式注册表取代 DOM 推断**：`src/composables/overlayRegistry.ts` 维护有序 token 栈（`hasOpenOverlay()` 读栈是否非空；`closeTopOverlay()` 按打开/z 序向栈顶发送 `requestClose` 供移动返回键复用）；删除全部 DOM 选择器嗅探。
2. **`App*` 封闭集与 `useOverlayReporting` 单点收口**：应用内所有会抑制快捷键的交互层必须经 `AppModal`、`AppSelect`、`AppTreeSelect`、`AppDatePicker`、`AppDropdown`、`AppPopconfirm` 等封闭 `App*` 封装或 `useAppDialog`（离场动画 `onAfterLeave` 后撤销）使用，由 `useOverlayReporting` 在组件实例作用域持有独立 token 并在卸载时兜底清除。任何绕过封装使用裸组件的行为，失效模式反转为「当场可见的误触发」，不再静默锁死。
3. **关键接线陷阱（不得声明 `show` prop）**：封装组件**严禁在 TypeScript 中声明 `show?: boolean` prop**——Vue 对缺失 `Boolean` prop 会转型为 `false` 而非 `undefined`，从而把非受控下拉锁死为永远打不开。现行以 `:show="resolvedShow"` 模板影子态绑定 + `@update:show` / `watch(attrs.show)` 双通道上报彻底规避该陷阱。

## 备选与否决

- 否决 DOM 可见性嗅探（`getClientRects` 仍靠人工维护 selector 集）与全局强设 `displayDirective: 'if'`（遗漏即静默复发、保留 class 耦合）。
