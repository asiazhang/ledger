<div align="center">

<img src="assets/icon.svg" alt="开源记账 OpenLedger 图标" width="88" height="88" />

# 开源记账 · OpenLedger

**把你的钱，装进自己的账本。**

开源、本地优先的个人与家庭资产管理应用。<br />
记好日常收支，也管清账户、投资、贷款、实物资产、保单、攒钱目标与养老规划。

<p>
  <a href="https://github.com/asiazhang/ledger/releases"><img alt="最新版本" src="https://img.shields.io/github/v/release/asiazhang/ledger?style=flat-square&color=b45309&label=Release" /></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square" /></a>
  <img alt="支持平台" src="https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Linux%20%7C%20Android-555?style=flat-square" />
</p>

<p>
  <a href="https://asiazhang.github.io/ledger/"><strong>官方网站 &amp; 界面预览</strong></a> ·
  <a href="#下载与安装">下载应用</a> ·
  <a href="CHANGELOG.md">更新日志</a> ·
  <a href="https://github.com/asiazhang/ledger/issues">反馈问题</a>
</p>

</div>

---

默认仅保存在你自己的设备上，**离线可用、不经由官方云端**。需要跨设备时，只需自备一个 S3 兼容对象存储桶即可自动同步，同步信封强制端到端加密，本地账本也支持整库加密。

> 当前处于早期快速迭代阶段，桌面端（macOS / Windows / Linux）与 Android 端均已切换为 NSH 原生应用。前往 **[官方网站](https://asiazhang.github.io/ledger/)** 可交互式预览全部功能界面，或直接在应用内体验随包演示账本。

## 为什么选择开源记账

- **数据只属于你**：账本就是你设备上的本地文件，没有官方账号、没有订阅费、没有第三方托管；支持整库加密、生物识别自动解锁（macOS Touch ID / Android BiometricPrompt）与一键隐藏全应用金额。
- **从记账到资产全局**：不止记收支，还将银行卡、信用卡、贷款、股票基金、实物资产、保单、攒钱目标与养老规划连成一套体系，净资产与收益一目了然。
- **多端同步，随手可记**：自备 S3 兼容存储即可在电脑与手机间自动同步——打开即同步、记完自动上传，按设备分片与 LWW 自动收敛，新设备可通过检查点快速引导加入。
- **内置 AI 助手工作台**：复用本机已安装的 Claude Code、Codex、Pi、DSH 或 Antigravity（`agy`）CLI，在应用内直接对话记账、对账、分析收支与导入第三方账单。

## 功能速览

| 模块 | 一句话看懂 |
| --- | --- |
| **概览** | 净资产、本月收支、投资概览、年度预算与财务自由度一屏掌握（内存快照瞬显、后台刷新） |
| **交易** | 快速「记一笔」（支出 / 收入 / 转账 / 买卖 / 借贷），支持筛选区间汇总、组合筛选、退款与点击下钻 |
| **账户与多账本** | 多币种账户实时算余额、信用卡额度与账单日、账户归档；支持个人 / 家庭多账本与随包演示账本 |
| **预算** | 按分类设月度 / 年度预算，自动年化汇总、往年回顾与实时超支提醒 |
| **投资** | 概览、盈亏、持仓、明细、标的 5 个页签；自动算盈亏与年化收益，一键同步 A / 港 / 美股与基金净值 |
| **定时计划** | 订阅（含年度回顾）、分期（支持锁定总利息）与定时转账自动落账，区分真实已扣款与折算月 / 年成本 |
| **贷款** | 独立管理房贷 / 车贷 / 消费贷，银行口径双腿还款，支持调息与提前还款重算未还期次 |
| **攒钱目标** | 虚拟多账户归集视图（1 目标关联多个真实账户），按本位币实时汇总进度并推算预计达成月份 |
| **养老规划** | 建档试算退休时点、预计月领与支出覆盖率，个人储蓄关联攒钱目标（仅供参考，不计入净资产） |
| **物品与实物资产** | 大件支出可转为物品算每日使用成本；实物资产独立估值并计入净资产 |
| **保单** | 管理保障期、保额、累计保费与理赔，内置 30 家常用国内保司字典 |
| **报表** | 收支概览、消费拆解、资产负债 3 个页签：含储蓄率趋势、现金流桑基图、消费节奏、分类下钻、商户排行与历史净资产走势 |
| **搜索** | 按关键字、拼音首字母、商品名、金额与日期组合快速检索 |
| **AI 助手** | 应用内 CLI Agent 对话工作台，经会话临时令牌调用本机 AI API，内置 12 篇第三方账单来源知识库 |
| **设置与同步** | 4 大分组 11 个页签：外观与偏好、币种与汇率、功能与自动化、分类管理、备份、同步、加密、存储位置、数据修复、AI 工具、关于与诊断 |

<details>
<summary><strong>展开查看详细功能说明</strong></summary>

- **净资产算法**：净资产 = 账户余额 + 持仓市值 + 在持实物资产估值（房贷与信用卡等负债直接抵减）。报表页的资产负债表与历史净资产走势和首页保持同一算法。
- **交易与搜索**：支持支出、收入、转账、退款、买入、卖出、基金转换、份额调整（拆股 / 送股）与现金分红；转账双向展示「转出 → 转入」。搜索覆盖备注、商品明细、账户与商户，支持拼音首字母和金额区间。
- **投资细节**：买入 / 卖出按先进先出（FIFO）自动匹配盈亏，并计算资金加权年化收益率（XIRR）；累计收益 = 持仓收益 + 已实现盈亏 + 累计分红。场外基金凭 6 位代码即查即添，自动回填名称与最新净值；买卖可选出资账户，现金进出准确归入对应余额。概览与投资页签支持内存 SWR 快照，切页瞬显并后台刷新。
- **预算与攒钱**：预算管花、攒钱管攒。父子分类并行设预算时同一笔支出不重复计入；攒钱目标采用纯虚拟多账户归集（活跃目标之间账户互斥，归档冻结快照并释放占用），不改动或新建真实账户。
- **贷款管理**：每笔贷款对应一个专属债务账户，每期按银行口径同事务落两笔流水（全额月供转账 + 当期利息支出），调息、部分提前还款与结清仅重算未还期次；手工误改或删单腿会在详情页提示对账异常并提供修复入口。
- **养老规划**：支持参保城市、缴费年限与未来缴费路径建档，估算基本养老金、支出覆盖率与养老缺口，并给出「相当于现在购买力」的折算结果；个人储蓄仅关联活跃攒钱目标。
- **物品与保单**：物品登记残值与处置后自动锁定最终每日成本；保费流水关联保单而不混入商户消费排行。内置 30 家常用国内保司字典（16 家头部人身险 + 14 家财产险）。
- **跨账本汇总**：多本账本各自独立记账，可合并查看跨账本投资只读总览（不同币种按当期汇率折算）。
- **多端同步与安全**：基于单库 `row_sync` v3（主库启用 WAL 模式，已退场独立 `sync.db`），自备 S3 兼容存储桶按设备分片同步，并发新增自动合并、同行修改按 LWW 收敛；同步信封强制使用至少 8 位的独立同步口令端到端加密（`LSE1`，拒收明文包，与本地库主口令解耦），S3 密钥与同步口令仅存入系统凭据存储与进程内存。整库加密密钥支持生物识别自动解锁（macOS Touch ID / Android Keystore + BiometricPrompt），支持忘记口令重置与金额隐私一键遮罩。
- **外观、主题与演示账本**：提供 9 套单轴扁平内置主题（默认跟随系统，含浅色、深色、Zinc、Midnight、Claude、Ghostty、Nikus、纯黑）；中英文界面完整支持；内置演示账本便于在真实账本之外浏览各模块效果。
- **按需精简入口**：设置「功能与自动化」页签提供 12 项功能开关（预算、报表、定时、商户、投资、物品、保单、实物资产、保司、养老、攒钱、贷款），暂时不用的模块可以随时隐藏而不删除数据。
- **桌面与移动适配**：桌面端（macOS / Windows / Linux）与 Android 端均基于 NSH 原生渲染，支持亮暗色主题跟随系统与移动端窄屏布局适配。

</details>

## AI 助手：3 步上手

1. 在 **设置 → AI 工具** 中启用本机已安装并完成登录的 CLI 工具（支持 Claude Code、Codex、Pi、DSH、Antigravity `agy`），按需配置模型白名单。
2. 在侧栏打开 **AI** 工作台，新建会话并选择工具、模型与思考等级；可直接发送自然语言，或附上账单文件（CSV / Excel / PDF / 图片）。
3. 助手通过仅当前会话有效的临时令牌访问本机 AI API，自动读取账户 / 分类规则与第三方账单来源知识库（12 篇常见平台指引），完成录入、去重与对账；会话转录本地持久化，退出应用时静默终止运行态。

> 自 `v0.21.0` 起，外部提示词分发与启动期令牌已退役，`127.0.0.1:9527` 仅接受应用内会话临时令牌（经子进程环境变量注入，绑定会话与账本指纹），不再支持外部客户端凭提示词令牌接入。顶部「本地 API 状态」保留为只读诊断弹层。

## 下载与安装

前往 [GitHub Releases](https://github.com/asiazhang/ledger/releases) 下载对应平台的最新版本安装包：

| 平台 | 架构 / 格式 | 安装与签名说明 |
| --- | --- | --- |
| **macOS** | Apple Silicon · `.dmg` / `.tar.gz` | 配置签名证书时经 Developer ID 签名与 Apple 公证；否则回退 ad-hoc 签名 |
| **Windows** | x64 · `.zip` / `.exe`（Inno Setup） | 安装包暂未签名；SmartScreen 提示时点「更多信息 → 仍要运行」 |
| **Linux** | x64 · `.AppImage` / `.deb` / `.tar.gz` | `.deb` 可用 `sudo dpkg -i` 安装；`.AppImage` 赋权后直接运行 |
| **Android** | arm64-v8a · `.apk` | Tag 发布使用正式签名（沿用原签名支持覆盖升级） |

所有发布包均通过 `nsh-latest.json`（搭配 `latest.json.sig` Ed25519 签名）统一分发，涵盖 `linux-x86_64`、`macos-aarch64`、`windows-x86_64`、`android-aarch64` 四端条目。桌面端支持应用内后台静默下载、就绪通知一键升级与退出自动安装（升级前自动备份）。旧版 Tauri 桌面客户端（`v0.12.0` 及以前）仅识别 `latest.json`，需前往 Releases 手动下载安装 NSH 版本。如遇问题欢迎到 [Issues](https://github.com/asiazhang/ledger/issues) 反馈。

## 从源码构建

```bash
git clone git@github.com:asiazhang/ledger.git
cd ledger
pnpm install
nsh build --release
```

构建产物输出到 `.nsh/out/`（也可直接运行 `./scripts/build.sh`）；本地开发与验证可在仓根执行 `nsh run`、`nsh check`、`nsh test`。

> 需要本机安装 Rust 工具链、Node.js、pnpm（版本由 `package.json` 的 `packageManager` 字段锁定）与 `nsh` CLI（版本范围由 `nsh.json` 声明，当前 `>=0.12.0, <0.13`，CI 固定 `v0.12.0`）。Linux 构建另需 GTK4 等系统依赖（见 `.github/docker/backend-ci.Dockerfile`）。开发命令与架构约定见 [AGENTS.md](AGENTS.md) 与 [docs/](docs/)。

## 路线图

项目公开演进方向以 GitHub 上带 `spec` 标签的 open issues 作为唯一事实源：[查看全部进行中 spec](https://github.com/asiazhang/ledger/issues?q=is%3Aissue+is%3Aopen+label%3Aspec)。**当前不承诺固定发布日期**，优先级与范围会随反馈调整。

当前追踪的公开方向（状态核对自 GitHub `spec` issues）：

- **终端界面（TUI）**：[#2770](https://github.com/asiazhang/ledger/issues/2770)（`open`）— 基于 NSH ratatui 的交互式终端界面（核心记账 + 养老规划，[ADR-0161](docs/adr/0161-nsh-tui-shell.md)）。
- **多端移动扩展**：[#2696](https://github.com/asiazhang/ledger/issues/2696)（`open`）— 移动端迁移至 NSH TSX（Android / iOS / 鸿蒙 HarmonyOS；Android 已基于 NSH 原生发布，iOS / 鸿蒙等扩展方向仍在追踪）。
- **桌面端 NSH 迁移追踪**：[#2643](https://github.com/asiazhang/ledger/issues/2643)（`open`）— NSH TSX 重写桌面端 UI（桌面端已切换为 NSH 原生发布并退役 Tauri，见 [ADR-0157](docs/adr/0157-retire-tauri-full-migration.md)，该 issue 仍保持 `open` 状态）。

## 版本与兼容性策略

在 `0.x` 阶段，仓库遵循以下四项约定（具体迁移与升级指引以对应版本的 [CHANGELOG.md](CHANGELOG.md) 为准）：

1. **版本节奏与破坏性变更**：次版本（`0.y.0`）可能包含破坏性变更，统一在 `CHANGELOG.md` 的 `BREAKING` 段显式标注并附升级/迁移说明；修订版本（`0.y.z`）聚焦缺陷修复与低风险调整。
2. **本地数据库仅向前迁移**：桌面端应用内自动更新安装前会创建更新前备份（`PreUpdateBackup`），**仅覆盖当前活动账本**（不遍历未解锁或非活动账本）。旧版本应用打开更高版本的数据库 schema 时，会被启动期版本超前守卫拦截并引导升级。
3. **多端同步协议兼容性**：不承诺跨越 `BREAKING` 同步协议版本的长期互通（例如 `v0.22.0` 的单层 `LSE1` 检查点快照，[ADR-0165](docs/adr/0165-sync-passphrase-decoupling-and-pairing-qr.md)）；发生不兼容变更时，各设备须同步升级并按 `CHANGELOG.md` 指引重新发布检查点。
4. **本地 AI API 与外部契约**：`0.x` 阶段不冻结本地 AI API 及其他外部集成契约，变更统一记录在 `CHANGELOG.md`（例如 `v0.21.0` 退役外部提示词令牌与启动期 Bearer 令牌）。

## 文档与导航

- **[官方网站](https://asiazhang.github.io/ledger/)** — 交互式界面预览与逐功能演示
- **[CHANGELOG.md](CHANGELOG.md)** — 各版本用户可见变更
- **[AGENTS.md](AGENTS.md)** — 开发者文档：架构原则、工作流与测试规范
- **[CONTEXT-MAP.md](CONTEXT-MAP.md)** — 领域词汇表地图（分域文档位于 `docs/contexts/`）
- **[docs/adr/README.md](docs/adr/README.md)** — 架构决策记录（ADR）索引与关键边界速查表
- **[docs/](docs/)** — 数据模型、API 契约与完整文档目录

## License

[MIT](LICENSE)
