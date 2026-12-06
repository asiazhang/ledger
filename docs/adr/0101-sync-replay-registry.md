# ADR-0101: 同步重放注册表——ReplayBinding 单点承载可重放契约，裁决域派生归域，三道门守契约

- 状态：已接受（#1006 落地并含实施前二轮勘误；决策 4(b) 守门载体随 #1591 改为 `Cargo.toml` 声明面判定）
- 日期：2026-09-11
- 作者：Ledger 项目
- 关联：#1006；ADR-0091（语义来源，本文仅接口化收敛）、ADR-0047（`build.rs` 扫描对照）、ADR-0087（断言强度）、ADR-0056（分层）、ADR-0112（crate 声明面守门）

## 背景

外来 op 的可重放契约原本散落于 ADR-0091 散文与 11 个域模块的 14 个自由函数（6 种命名、2 种返回形状 `Result<()>` vs `Result<ReplayEffect>`），且 `entity()` 与 serde tag 构成无测试兜底的双源。注意三处 14 臂 `match` 本已由编译器穷尽检查，真正缺口是**双源漂移、形状发散与契约不可发现**。

此外实施前核查发现历史缺陷（勘误证据）：`PriceCommand::subject()` 原返回 `"market_price"` / `"price_history"`，而 serde tag、`entity()` 与 `sync_ops.entity` 列均为 `"price"`，导致 price 类 op 的 LWW 检索永不命中、跨轮乱序时输者覆盖赢者（`price` LWW 从未生效）。

## 决策

### 1. 载体：`sync_engine` 内 `ReplayBinding` 单点注册表

`DomainCommand`、`ReplayEffect` 与 trait `ReplayBinding`（携带 `ENTITY: &'static str`、`subject()`、`replay()`）放契约模块（`command`），14 个适配器实现集中在引擎注册表模块（`registry`）封装现有域函数，保持 `sync → domains` 单向依赖，域侧不引入对引擎的反向引用。

### 2. 裁决域派生与标签单源化

`DomainCommand::subject()` 返回 `(&'static str, Option<Cow<'_, str>>)`：删除 `entity()`，op 落库与挂起行 `entity` 列统一读 `subject().0`；`subject()` impl 驻 `registry` 与绑定同居并一律取 `ENTITY`（`{serde tag, ENTITY}` 精确两源），命令类型自身只负责**自然键派生**（保留各域自然形状）。顺带将 `PriceCommand` 裁决域标签统一为 `"price"` 复活 LWW（`instrument_id` 为不含 `|` 的 UUID，与 `uuid|ISO周` 键天然不相交，列值仍为 `"price"` 零混合）。

### 3. 返回形状不强行统一：`ReplayEffect` 迁入契约层

13 个 `Result<()>` 由适配层映射为 `Applied`，仅 `scheduled` 透传 `ReplayEffect`——期次幂等命中（`IdempotentHit`）属 `OccurrenceKey` 独有语义，不逼其余 13 域返回假状态；`ReplayEffect` 随契约词汇定位迁入契约模块。

### 4. 三道门

- **(a) 双源门（`sync_engine` wire 测试）**：穷尽 `match` + 兜底 panic 样本轮询，断言每变体 serde tag == `ENTITY`，漏补样本运行时必红；
- **(b) 契约依赖门（随 #1591 演进）**：原在 `check-structure.ts` 文本扫描允许业务域引用契约模块与白名单 `{DomainCommand, record_local, device_id}`、禁止引用 `ops` / `engine` / `model` 等内部件，从结构上保住「重放不产本地 op」；crate 拆分与协议下沉 `ledger-sync-protocol` 后（#1591），该门升级为 `Cargo.toml` 声明面严禁业务域依赖 `ledger-sync-engine`（未声明依赖更直接编译失败），规则更严；
- **(c) 注册完备门（编译器）**：穷尽 `match` 引用绑定，删任一绑定即编译失败。

### 5. wire 契约零破坏

`DomainCommand` serde 输出、`sync_ops.entity` 列取值与挂起行字段不动（除复活失效的 price LWW 外零行为变化），兼容 ADR-0091 只增不改契约。

## 备选与否决

- **`ReplayBinding` impl 放进各域文件**：虽离域更近，但引入 13 条「业务域 → `sync_engine`」反向边，破坏自然单向依赖；
- **`build.rs` 扫描生成（ADR-0047 先例）**：彼处为 Rust↔TS 跨语言双源所迫；此处纯 Rust 内穷尽 `match` 已由编译器守门，扫描器成本买不到新守门力；
- **声明宏单点生成 enum 与三方法**：损害已发布 wire 契约 enum 的可评审性与 IDE 导航。

## 代价与边界

- 13 处 `() → Applied` 适配转发与样本 JSON 维护，是诚实保留返回形状差异与消除双源的固定成本；
- 词汇表（`CONTEXT-sync`）只收「重放注册表」概念词条，机制细节以本 ADR 为唯一解释处。
