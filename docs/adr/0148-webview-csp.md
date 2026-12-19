# ADR-0148: Tauri WebView 生产 CSP 与 dev/prod 分离

- 状态：已采纳
- 日期：2026-12-18
- 关联：`#2290`（本地攻击面收口）、`#2294`、`ADR-0147`（HTTP API 威胁模型）、`ADR-0124`（自动更新）、`ADR-0143`（Mock Backend）、`ADR-0083`（守门挂载）、`ADR-0145`（注释禁令）

## 现行决策

1. **威胁模型与定位**：本地打包 Tauri 2 应用无远程页面，原 `"csp": null` 使任意前端 XSS 注入脚本都可直接调用全部 Tauri IPC 命令。CSP 作为纵深防御层：承重指令 `script-src 'self'` 阻断注入脚本执行，`connect-src` 收窄外发通道；同用户本地进程（见 ADR-0147）、同源脚本逻辑漏洞及 `style-src` 放行带来的样式注入在模型外。
2. **生产策略（限制性基线 + 逐项登记放行）**：`src-tauri/tauri.conf.json` 的 `app.security.csp` 设为闭集字符串（未列指令如 `font`/`worker`/`media`/`manifest` 回落 `default-src 'self'`，不放行未启用的 `asset:`）：
   ```
   default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost https://ipc.localhost; object-src 'none'; base-uri 'self'; form-action 'self'; frame-src 'none'
   ```
   - `script-src 'self'`：**承重指令**，零内联脚本、零 `'unsafe-inline'`/`'unsafe-eval'`（Vue 3 生产构建与 Chart.js 均无需）。
   - `style-src 'self' 'unsafe-inline'`：**唯一框架放宽**；Naive UI `css-render` 运行时注入含动态主题变量的 `<style>`（不可哈希、静态配置无 nonce 通道，禁内联时 58 处样式被拦截），仅残留样式注入面、不扩大脚本执行面。
   - `img-src 'self' data:`：`data:` 仅放行库内 1×1 透明占位 gif，无远程图与 `blob:`。
   - `connect-src 'self' ipc: http://ipc.localhost https://ipc.localhost`：覆盖 WKWebView/WebKitGTK（`ipc:`）与 Windows WebView2（`http(s)://ipc.localhost`）回环 IPC 通道，不构成远程面。
   - 其余基线：`default-src`/`base-uri`/`form-action` 为 `'self'`，`object-src`/`frame-src` 为 `'none'`。
3. **dev/prod 分离**：`devCsp` 仅 `tauri dev` 生效、不影响生产 `csp`，与生产策略逐指令全等，**仅** `connect-src` 追加 Vite/HMR 回环开发源 `ws://localhost:* http://localhost:* ws://127.0.0.1:* http://127.0.0.1:*`（`script-src 'self'` 保持不放宽）。
4. **更新链路与验证边界**：更新检查/下载由 Rust updater 直连 GitHub endpoints（ADR-0124），不受 CSP 约束；WebView 内启动、图表与设置页更新入口三链路已在 mock 生产构建 + dev 下零违规实测，release 构建已确认原样内嵌策略字符串。浏览器实测不覆盖 Tauri 容器内真实 IPC fetch（`connect-src` 按 Tauri 官方口径登记），WKWebView/WebView2 真机冒烟留待发布前人工兜底。
5. **守门**：`scripts/check-csp.ts` 对双键做闭集断言（缺生产 `csp`、token 漂移、出现 `'unsafe-eval'`/`*`/远程源、缺 IPC 源、dev 在 `connect-src` 外漂移或放行非回环源均红），挂载 `scripts/check.sh`、CI `gates` job 与 `scripts/gate-mounts.ts`，带删除生产策略即红的负向用例。

## 备选与否决

- **不设生产 CSP / 远程白名单**：三链路在零放宽 `script-src` 下全通，且应用零远程内容，否决。
- **样式哈希或 nonce 收紧 `style-src`**：Naive UI 运行时样式含动态主题变量且无服务端注 nonce 通道，不可行，否决。
- **dev 沿用生产单键**：会拦截 Vite HMR websocket，破坏开发热更新，否决。
