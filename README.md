<div align="center">

<img src="apps/nsh-ui/assets/icon.svg" alt="开源记账 OpenLedger 图标" width="88" height="88" />

# 开源记账 · OpenLedger

**把你的钱，装进自己的账本。**

开源、本地优先的个人与家庭资产管理应用。<br />
记好日常收支，也管清账户、投资、实物资产、保单、攒钱目标与养老规划。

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

默认仅保存在你自己的设备上，**离线可用、不经由官方云端**。需要跨设备时，只需自备一个 S3 兼容对象存储桶即可自动同步，同步包与本地账本均可加密。

> 当前处于早期快速迭代阶段，桌面端（macOS / Windows / Linux）已全面切换为 NSH 原生应用；Android 端正在迁移中（跟踪于 [#2696](https://github.com/asiazhang/ledger/issues/2696)）。前往 **[官方网站](https://asiazhang.github.io/ledger/)** 可交互式预览全部功能界面。

## 为什么选择开源记账

- **数据只属于你**：账本就是你设备上的本地文件，没有官方账号、没有订阅费、没有第三方托管；支持整库加密、Touch ID 自动解锁与一键隐藏全应用金额。
- **从记账到资产全局**：不止记收支，还将银行卡、信用卡、负债、股票基金、实物资产、保单、攒钱目标与养老规划连成一套体系，净资产与收益一目了然。
- **多端同步，随手可记**：自备 S3 兼容存储即可在电脑与手机间自动同步——打开即同步、记完自动上传，冲突自动合并，新设备一键快速加入。
- **AI 帮你记账与搬家**：一键复制提示词给 Cursor、Claude Code 等 AI 助手，把日常账单或历史导出交给它自动录入、去重与对账。

## 功能速览

| 模块 | 一句话看懂 |
| --- | --- |
| **概览** | 净资产、本月收支、投资概览、年度预算与财务自由度一屏掌握 |
| **交易** | 快速「记一笔」（支出 / 收入 / 转账 / 买卖 / 借贷），支持组合筛选、退款与点击下钻 |
| **账户与多账本** | 多币种账户实时算余额、信用卡额度与账单日、账户归档；个人与家庭多账本独立管理 |
| **预算** | 按分类设月度 / 年度预算，自动年化汇总并实时提醒超支 |
| **投资** | 概览、盈亏、持仓、明细、标的 5 个页签；自动算盈亏与年化收益，一键同步 A / 港 / 美股与基金净值 |
| **定时计划** | 订阅、分期与定时转账自动落账，区分真实已扣款与折算月 / 年成本 |
| **攒钱目标** | 一目标一专属账户隔离日常花销，按月存入节奏自动推算预计达成月份 |
| **养老规划** | 建档试算退休时点、预计月领与支出覆盖率，可关联攒钱目标（仅供参考，不计入净资产） |
| **物品与实物资产** | 大件支出可转为物品算每日使用成本；实物资产独立估值并计入净资产 |
| **保单** | 管理保障期、保额、累计保费与理赔，内置 30 家常用国内保司字典 |
| **报表** | 收支概览（含现金流桑基图）、消费拆解（分类下钻与商户排行）、资产负债（含历史净资产走势） |
| **搜索** | 按关键字、拼音首字母、商品名、金额与日期组合快速检索 |
| **AI 记账** | 本机受保护 HTTP 接口，支持日常增量记账与历史账单批量迁移 |
| **设置与同步** | 通用、分类、币种、数据（备份 / 位置 / 加密 / S3 同步 / 修复）、定时、功能开关、关于 7 个页签 |

<details>
<summary><strong>展开查看详细功能说明</strong></summary>

- **净资产算法**：净资产 = 账户余额 + 持仓市值 + 在持实物资产估值（房贷与信用卡等负债直接抵减）。报表页的资产负债表与历史净资产走势和首页保持同一算法。
- **交易与搜索**：支持支出、收入、转账、退款、买入、卖出、基金转换、份额调整（拆股 / 送股）与现金分红；转账双向展示「转出 → 转入」。搜索覆盖备注、商品明细、账户与商户，支持拼音首字母和金额区间。
- **投资细节**：买入 / 卖出按先进先出（FIFO）自动匹配盈亏，并计算资金加权年化收益率（XIRR）；累计收益 = 持仓收益 + 已实现盈亏 + 累计分红。场外基金凭 6 位代码即查即添，自动回填名称与最新净值；买卖可选出资账户，现金进出准确归入对应余额。
- **预算与攒钱**：预算管花、攒钱管攒。父子分类并行设预算时同一笔支出不重复计入；攒钱目标使用独立专属账户，与日常消费卡隔离。
- **养老规划**：支持参保城市、缴费年限与未来缴费路径建档，估算基本养老金、支出覆盖率与养老缺口，并给出「相当于现在购买力」的折算结果。
- **物品与保单**：物品登记残值与处置后自动锁定最终每日成本；保费流水关联保单而不混入商户消费排行。
- **跨账本汇总**：多本账本各自独立记账，可合并查看跨账本投资只读总览（不同币种按当期汇率折算）。
- **多端同步与安全**：自备 S3 兼容存储桶，提供厂商预设与保存前连通性测试；无法自动合并的操作会进入挂起清单逐条可查，不中断同步。整库加密密钥存入系统钥匙串（macOS 支持 Touch ID），支持忘记口令重置与金额隐私一键遮罩。
- **按需精简入口**：设置「功能」页签提供 10 项功能开关（预算、报表、定时、商户、投资、物品、保单、实物资产、保司、养老），暂时不用的模块可以随时隐藏而不删除数据。
- **桌面与移动适配**：桌面端基于 NSH 原生渲染，支持亮暗色主题跟随系统；Android 端迁移中（[#2696](https://github.com/asiazhang/ledger/issues/2696)）。

</details>

## AI 记账：3 步上手

1. 在应用侧栏打开 **AI** 页，点击复制入口提示词（内含仅本机可访问的端口与本次启动的动态令牌）。
2. 把提示词和你导出的账单（或一句自然语言流水）发给 Cursor、Claude Code 等 AI 助手。
3. AI 会自动拉取你的账户与分类规则，批量写入并自动去重；迁移完成后可自动核对账目。

> 进阶能力（如股票基金交易、基金转换、份额调整与分红）会在 AI 需要时按需读取，无需手工维护长文档。

## 下载与安装

前往 [GitHub Releases](https://github.com/asiazhang/ledger/releases) 下载对应平台的最新版本安装包：

| 平台 | 架构 / 格式 | 安装与签名说明 |
| --- | --- | --- |
| **macOS** | Apple Silicon · `.dmg` / `.tar.gz` | 配置签名证书时经 Developer ID 签名与 Apple 公证；否则回退 ad-hoc 签名 |
| **Windows** | x64 · `.zip` / `.exe`（Inno Setup） | 安装包暂未签名；SmartScreen 提示时点「更多信息 → 仍要运行」 |
| **Linux** | x64 · `.AppImage` / `.deb` / `.tar.gz` | `.deb` 可用 `sudo dpkg -i` 安装；`.AppImage` 赋权后直接运行 |
| **Android** | 迁移中（[#2696](https://github.com/asiazhang/ledger/issues/2696)） | 旧版 Tauri APK 停发（见历史 Releases），待 NSH Android 发布后恢复覆盖升级（[ADR-0157](docs/adr/0157-retire-tauri-full-migration.md)） |

桌面端（macOS / Windows / Linux）基于 NSH 分发并通过 `nsh-latest.json` 支持应用内检查更新与验签升级；旧版 Tauri 桌面客户端仅识别 `latest.json`，需前往 Releases 手动下载并安装 NSH 版本。如遇问题欢迎到 [Issues](https://github.com/asiazhang/ledger/issues) 反馈。

## 从源码构建

```bash
git clone git@github.com:asiazhang/ledger.git
cd ledger
pnpm install
cd apps/nsh-ui
nsh build --release
```

构建产物输出到 `apps/nsh-ui/.nsh/out/`（也可直接运行 `./scripts/build.sh`）；本地开发运行可执行 `cd apps/nsh-ui && nsh run`。

> 需要本机安装 Rust 工具链、Node.js、pnpm（版本由 `package.json` 的 `packageManager` 字段锁定）与 `nsh` CLI（CI 版本见 `.github/workflows/build.yml`）。Linux 构建另需 GTK4 等系统依赖（见 `.github/docker/backend-ci.Dockerfile`）。开发命令与架构约定见 [AGENTS.md](AGENTS.md) 与 [docs/](docs/)。

## 文档与导航

- **[官方网站](https://asiazhang.github.io/ledger/)** — 交互式界面预览与逐功能演示
- **[CHANGELOG.md](CHANGELOG.md)** — 各版本用户可见变更
- **[AGENTS.md](AGENTS.md)** — 开发者文档：架构原则、工作流与测试规范
- **[CONTEXT-MAP.md](CONTEXT-MAP.md)** — 领域词汇表地图（分域文档位于 `docs/contexts/`）
- **[docs/](docs/)** — 数据模型、API 契约与架构决策记录（ADR）

## License

[MIT](LICENSE)
