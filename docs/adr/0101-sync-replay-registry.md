# ADR-0101: 同步重放注册表——`ReplayBinding` 单点收口与裁决域单源

- 状态：已接受
- 日期：2026-09-11（收敛：2026-12-07）
- 关联：ADR-0091（同步语义）、ADR-0112（后端 crate 依赖方向守门）

## 现行决策

1. **`ReplayBinding` 注册表住 `sync_engine`**：`DomainCommand` 与 `ReplayEffect` 住 `sync-protocol`，14 个绑定适配器全部集中在 `sync_engine` 注册表封装现有域函数，保持 **`sync_engine → 域 crate` 单向依赖**（结构守门禁止域 crate 反依 `sync_engine`，从构造上保住「重放不产本地 op」）。
2. **裁决域标签单源化、不强统一返回形状**：删 `entity()`，op 落库与 `ParkedOp` 统一读 `subject().0`（取各绑定唯一 `ENTITY` 常量，修复早期 `PriceCommand` 标签分叉致 LWW 从未命中的缺陷）；仅 `scheduled` 透传 `ReplayEffect::IdempotentHit`（`OccurrenceKey` 独有语义），其余 13 域由适配层映为 `Applied`。
3. **三道门守契约**：wire 样本测试断言 serde tag == `ENTITY`、`Cargo.toml` 禁域反依 `sync_engine`、编译器穷尽 `match` 缺绑定即编译红。

## 备选与否决

- **将 `ReplayBinding` impl 放进各域文件 / 宏生成契约 enum / `build.rs` 扫描**：分别引入 13 条反向依赖边、损害已发布 wire enum 可评审性、或毫无增益（纯 Rust 穷尽 `match` 已有编译器守门），全部否决。
