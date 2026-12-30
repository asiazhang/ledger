# ADR-0163: 移动端编译期能力裁剪边界——裁宿主能力不裁业务域、与功能开关正交

- 状态：已接受并落地
- 日期：2026-12-30
- 关联：ADR-0088（移动端 UI 适配）、ADR-0091（多端同步）、ADR-0112（后端 Workspace Crate 拆分）、ADR-0116（功能开关）、ADR-0147（本地 HTTP API 威胁模型）、ADR-0158（应用内本地 CLI Agent 对话工作台）

## 背景

移动端（Android / 未来 iOS）不需要对外暴露本地 HTTP / OpenAPI 接口，也无法拉起本机 CLI Agent。现状中 `ledger-native` 已在移动目标下关闭 `ledger-app-core` 的 `api-server` feature，但仍存在三处漏网耦合：

1. 13 个业务域 crate（`accounts`、`budget`、`categories`、`currencies`、`investment`、`item`、`loan`、`merchants`、`pension`、`physical-asset`、`policy`、`savings-goal`、`transaction`）无条件依赖 `utoipa`（且均携带未使用的 `axum_extras`）；
2. `ledger-app-core` 的 `agent` 模块（依赖进程派生能力）无 feature gate，移动端仍将其完整编入（`ledger-native` 的 `support` 模块也无条件引入 `AgentEvent`）；
3. 前端 `MobileShell` 按窗口宽度（`isMobileTier`）而非平台能力（`isDesktopAvailable`）拦截 AI 路由，与设置页的平台判定口径不一致，易误拦窄屏桌面窗口。

此外，仓库已有「功能开关」（ADR-0116）特指运行时仅隐藏导航入口、不减包体也不停后台，若不明确命名与边界，容易将二者混淆。

## 决策

1. **只裁非移动端宿主能力，保留全部业务域**：裁剪对象限定为本地 HTTP API / OpenAPI（`api-server` + 各域 `utoipa`）与桌面内置 CLI Agent（`local-agent`）。全部业务域（含投资行情同步、备份、同步引擎、预算、贷款、保单、物品、实物资产、储蓄目标、养老规划等）在移动端完整保留，保证多端同步重放 `DomainCommand`（ADR-0091）、净资产汇总、跨表外键与本地库口径在各端一致。
2. **编译期裁剪与 ADR-0116 功能开关严格正交**：本决策属于构建期 Cargo feature 裁剪（排除代码与依赖、减小产物与攻击面），不改变「功能开关」（运行时仅隐藏入口）的语义，也不进入设置页开关清单。
3. **OpenAPI 合并入 `api-server` 边界，域 crate `utoipa` 可选化**：
   - 上述 13 个业务域 crate 统一改为可选 `openapi` feature（`openapi = ["dep:utoipa"]`），移除未使用的 `axum_extras`；
   - 不为桌面端单独拆分「开启 HTTP API 但关闭 `/api/v1/openapi.json`」的构建档；`ledger-app-core` 的 `api-server` 直接拉起各域 `openapi` feature，移动端关闭 `api-server` 后 `utoipa` 彻底零编译。
4. **`local-agent` 与 `api-server` 独立设 feature**：`ledger-app-core` 新增默认关闭的 `local-agent` feature，收口 `agent` 模块，与 `api-server` 解耦。非移动端目标同时启用 `api-server` 与 `local-agent`；移动目标双关。
5. **移动端保留稳定 IPC 错误码桩**：`ledger-native` 在移动目标继续保留 `LedgerAgent` 与 `get_api_server_status` 的最小错误码桩（分别返回 `agent.disabled-on-mobile` 与 `api-server.disabled-on-mobile`），维持 `gates` 锁定白名单契约不变，避免前端误调时触发缺方法异常；同时将 `support` 模块中的 `AgentEvent` 与 `push_agent_event` 收口至非移动端条件编译。
6. **前端保持单包，统一按平台能力判定 AI 入口**：`app` 维持单一 JS bundle，暂不做移动端物理分包剔除；AI 路由与设置入口统一按 `isDesktopAvailable` 拦截（替代按宽度 `isMobileTier` 拦截），保证真移动端隐藏入口并展示只读提示，窄屏桌面窗口不再被误拦。
7. **显式守门防回退**：除既有的 `ledger-infra` 默认 feature gate-off 编译门外，须补充：
   - `ledger-app-core` 默认双关、`--features api-server` 单开、`--features local-agent` 单开三种形态的编译检查（防止两 feature 隐式耦合及漏写条件编译）；
   - `ledger-app-core` 默认 feature 依赖图零 `utoipa` / `axum` / `tower-http` 检查（防止新域 crate 再次无条件引入依赖而静默回流移动端）。

## 备选与否决

- **按需裁剪业务域（如养老、贷款、保险、行情同步）**：会导致不同端重放同一同步 `OpLog` 时缺领域逻辑，破坏净资产与跨表口径一致性，且显著放大测试矩阵，否决。
- **把 `openapi` 与 `api-server` 在 `ledger-app-core` 拆成两档**：当前桌面端 AI API 的文档测试与契约守护依赖 OpenAPI，尚无桌面端单独裁掉 `openapi.json` 的真实需求，多出的组合矩阵得不偿失，否决。
- **将 `agent` 并入 `api-server` feature**：二者职责正交（`agent` 无直接依赖 `api_server`），合并会模糊边界，否决。
- **在移动端从 `ledger-native` 完全注销 `LedgerAgent`**：会改变 IPC 表面并在前端未守卫调用时抛缺方法崩溃，不如保留最小错误码桩稳妥，否决。
- **同步改造前端做移动端 JS bundle 物理剔除**：会打破 NSH 单入口构建模型，当前收益未实测，留待后续确有包体压力再评估，否决。

## 后果

- 落地后移动端产物彻底排除 `utoipa`（含过程宏与 schema 生成代码）、`axum`、`tower-http` v0.7（`api-server` 使用的 HTTP 层；业务域 `ledger-market-sync` 经 `reqwest` 传递引入的 `tower-http` v0.6 属保留业务域依赖，不在本次裁剪范围）以及 `agent` 模块实现与进程派生代码，缩短 Android 编译耗时并缩小体积与攻击面。
- 新增业务域 crate 若需导出 OpenAPI schema，须遵循可选 `openapi` feature 约定并由 `ledger-app-core` 的 `api-server` 拉起；守门检查会在 CI 中拦截无条件引入。
- 窄屏桌面端将恢复 AI 路由可达性，需同步复核相关 `MobileShell` 平台用例。
