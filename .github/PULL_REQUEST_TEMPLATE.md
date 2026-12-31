## 变更摘要

<!-- 简要说明改动动机与内容 -->

关联 Issue：<!-- 例如 Closes #123，若无则留空或删除 -->

## 影响范围与兼容性

- 受影响域 / 入口：
- 是否涉及数据库迁移、同步协议或对外 API 破坏性变更：否 / 是（请说明迁移方式与 `CHANGELOG.md` 更新）
- 是否新增或修改用户可见文案（已同步 `locales/*.zh-Hans.json` 与 `locales/*.en.json`）：否 / 是

## 验证清单

- [ ] `./scripts/check.sh`（或文档改动运行 `./scripts/check-docs.sh`）
- [ ] `./scripts/test.sh`（涉及 Rust 或 NSH UI 改动时）
- [ ] 遵守零注释禁令（ADR-0145），关键决策已写入对应 ADR / 文档
- [ ] 已通读完整 diff，无无关改动或敏感数据
