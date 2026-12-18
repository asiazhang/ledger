# ADR-0147: Tauri WebView 生产 CSP 与 dev/prod 分离

- 状态：已采纳
- 关联：伞单 `#2290`（本地攻击面收口）、本票 `#2294`、`ADR-0124`（tauri updater 自动更新）、`ADR-0143`（浏览器 Mock Backend）、`ADR-0083`（守门挂载登记单源）、`ADR-0145`（注释禁令——策略理由不落代码注释，住本 ADR 与守门脚本数据面）

## 背景

应用为本地打包的 Tauri 2 应用，前端代码与页面全部随包分发、无远程页面，安全配置长期为 `"csp": null`（WebView 无任何内容安全策略）。威胁模型（WebView 侧，先行登记于此；同伞单 HTTP API 子票 `#2293` 的威胁模型 ADR 落地后互引）：

- **要防的升级路径**：前端一旦出现 XSS（未来代码漏洞、依赖投毒等），无 CSP 时注入脚本可直接调用 Tauri IPC 的全部已注册命令（账本读写、文件选择、更新重启等 capability 面），等于把 WebView 里的一个脚本执行点升级为整个应用的权限面。
- **CSP 在此模型内的定位**：纵深防御的一层。承重指令是 `script-src 'self'`——注入的内联/远程脚本根本不执行，XSS 的利用起点被堵；`connect-src` 把外发通道收窄到本源与 Tauri IPC 回环主机，使已执行脚本无法把内存中的数据（解锁口令、密钥）投递到攻击者服务器。其余指令为基线收口。
- **模型外**：同用户本地进程（可直接读写库文件与调用同一 IPC 接口进程外通道，不在本票范围，口径与伞单一致）；已打包同源脚本自身的逻辑漏洞（capability 层的问题）；样式注入（见决策 1 对 `style-src` 放行的残余登记）。

## 决策

### 1. 生产策略：限制性基线 + 逐项登记放行

`src-tauri/tauri.conf.json` 的 `app.security.csp` 设为（string 形态，与 `check-csp` 守门的闭集一一对应）：

```
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost https://ipc.localhost; object-src 'none'; base-uri 'self'; form-action 'self'; frame-src 'none'
```

逐项口径：

| 指令 | 取值 | 理由 |
|---|---|---|
| `default-src` | `'self'` | 基线收口，其余指令未列者（font/worker/media/manifest 等）全部回落自源；仓内无 `@font-face`、无 Worker 构造，实测零拦截 |
| `script-src` | `'self'` | **承重指令**。生产构建零内联脚本、零 `eval`/`new Function`（产物扫描 + 浏览器实测：Vue 3 生产运行时与 Chart.js 均不需要）；不放 `'unsafe-inline'`/`'unsafe-eval'` |
| `style-src` | `'self' 'unsafe-inline'` | **唯一放宽，框架必需**：Naive UI 的 css-render 在运行时经 `<style>` 元素注入组件样式（动态主题变量，不可哈希、静态配置无注 nonce 通道）。实测：无此放行时主界面与设置页合计 58 处内联样式被策略拦截、界面失去组件样式。残余：允许样式注入（视觉欺骗与属性选择器侧信道），不扩大脚本执行面，本地打包模型下可接受 |
| `img-src` | `'self' data:` | `data:` 仅为库内 1×1 透明占位 gif 的实测拦截证据（`R0lGODlhAQABAAAAACH5BAEKAAEAL…`）；无远程图、无 `blob:` 需求（仓内无 `<img>`/`createObjectURL` 面） |
| `connect-src` | `'self' ipc: http://ipc.localhost https://ipc.localhost` | Tauri IPC 通道：macOS/Linux 的 WKWebView/WebKitGTK 走 `ipc://localhost` 自定义协议（`ipc:` 方案源覆盖），Windows WebView2 走 `http://ipc.localhost`（Tauri 官方 CSP 示例同形态）；`https` 同主机形态一并登记——两者均为回环 IPC 专用主机，不构成远程面。缺其一时 Tauri 会静默降级到 postMessage 或断连 |
| `object-src` | `'none'` | 插件对象全禁 |
| `base-uri` / `form-action` | `'self'` | 基址与表单提交不外发 |
| `frame-src` | `'none'` | 应用不嵌入任何框架 |

未设 `font-src`/`worker-src`/`media-src`/`manifest-src`：回落 `default-src 'self'`。`asset:` 方案不放行——资产协议未启用，与本票无关的未来需求须先修订本 ADR。

### 2. dev/prod 分离

双键并存（Tauri 惯例）：`devCsp` 在 `tauri dev` 时生效、**不影响生产构建的生效策略**（生产只读 `csp`）。dev 策略与生产策略逐指令全等，**仅** `connect-src` 追加 Vite 开发源：`ws://localhost:* http://localhost:* ws://127.0.0.1:* http://127.0.0.1:*`（dev server 本源与 HMR websocket）。实测（dev server + 策略头注入）证明 dev 亦不需要语义放宽：`script-src 'self'` 足够（Vite dev 客户端、Vue SFC HMR 与 vanilla-extract dev 样式注入均可运行），无 `'unsafe-eval'` 需求。

### 3. 更新链路不受策略影响（口径登记）

自动更新的检查/下载请求由 Rust 侧 updater 插件发往配置的 GitHub endpoints（ADR-0124），不经 WebView、不受 CSP 约束。策略验收仍覆盖**入口可达性**：设置页「通用」tab 的更新卡（`get_update_surface` → `check_for_updates` 命令，UI 面在 WebView 内）——入口渲染与点击到达结果态必须在策略下成立（实测证据见下）。

### 4. 守门

`scripts/check-csp.ts`（issue #2294）：解析 `tauri.conf.json` 的双键策略为闭集断言——生产 `csp` 为空/null、任一指令偏离登记 token 集、出现 `'unsafe-eval'`/`*`/远程源、缺 Tauri IPC 必备源、dev 与生产在 `connect-src` 之外漂移、dev 放行非回环开发源，全部变红并指向本 ADR。挂载 `scripts/check.sh` + CI frontend job + `scripts/gate-mounts.ts` 登记（ADR-0083）。删除生产策略即红（包装测试负向判据覆盖）。

## 实测证据（2026 年，基线 main @ `2c17b8d7`）

方法：`pnpm exec vite build --mode mock` 的 mock 生产构建（ADR-0143）以响应头注入候选策略，Chromium（Playwright）走完整三链路并采集控制台；同时以无 CSP 基线同口径对照；dev 策略同法对 Vite mock dev server 复测。

- **链路 1 启动**：主界面渲染正常（文本量与基线一致），Naive UI 的 35 个运行时 `<style>` 元素随 `'unsafe-inline'` 放行生效。
- **链路 2 图表**：报表页分类图 canvas 1046×192，非透明像素 10273，与无 CSP 基线逐像素计数一致——Chart.js canvas 绘制无策略拦截。
- **链路 3 更新入口**：设置页点「检查更新」到达「已是最新」结果态（mock 命令回 `same`），全程零 CSP 违规、零 console error。
- **反证**：全严格策略（`style-src 'self'` 无内联）拦截 58 处内联样式；`img-src 'self'`（无 `data:`）拦截 1 处库内 1×1 gif——即决策 1 两项登记放行的实测依据。dev 策略：三链路零违规，HMR websocket `ws://localhost:1420` 联通。
- **局限（诚实登记）**：浏览器实测不覆盖 Tauri 容器内 IPC fetch——其 `connect-src` 源按 Tauri 官方 CSP 口径登记（决策 1）。release 构建已实证策略字符串原样编译进产物（二进制内嵌文本与配置逐字一致）；本机 Xvfb 冒烟在 WebView 的 EGL 初始化处中止（VM 缺 mesa swrast 驱动，发生在内容加载之前，与策略无关），故 WKWebView/WebView2 平台差异与真机 GUI 冒烟留待发布前人工兜底，不冒充已自动化覆盖。

## 备选与否决

- **不设生产 CSP（退路）**：仅当实测证明生产策略与某条链路不可兼容且无收口办法时才成立。本票实测三链路全通、且 `script-src` 可收到零放宽，退路不触发，否决。
- **样式哈希/nonce 收紧 `style-src`**：Naive UI 注入内容含随主题变化的 CSS 变量文本，哈希随构建漂移、静态双键配置没有注 nonce 的服务端通道——不可行，登记 `'unsafe-inline'` 为框架必需放行。
- **dev 沿用生产策略（单键）**：HMR websocket 会被 `connect-src` 回落基线拦截，dev 实时刷新失效；双键分离且守门限定 dev 的放宽面，否决单键。
- **远程内容白名单**：应用零远程内容，出票口径即排除，不予考虑。
