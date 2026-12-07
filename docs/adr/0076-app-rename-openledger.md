# ADR-0076: 应用更名「开源记账 / OpenLedger」——显示名与发布契约永久解耦

- 状态：已接受
- 日期：2026-09-05（收敛：2026-12-07）
- 关联：ADR-0049（按界面语言取双名）、ADR-0074（Android applicationId）、ADR-0089（英文禁用 `Ledger` 指称账本）、ADR-0124（发布产物命名）

## 现行决策

1. **双名定案**：中文显示「开源记账」、英文显示「OpenLedger」；明确知情接受非商业场景下与既有海外/开源项目英文撞名（优先简洁而非生僻自造词，不参加应用商店搜索竞争）。
2. **显示名与内部契约词根永久解耦（不可逆冻结）**：
   - 应用标识符 `com.zhangheng.ledger` **永不再改**（桌面数据目录由其派生且 Android `applicationId` 继承于此）；
   - 兼容词根一律不动：主库名 `ledger.db`、受管备份前缀 `ledger-backup-` / `ledger-auto-`、对 AI 的协议称谓 `Ledger API`、以及 Rust crate / package / 仓库内部名。

## 备选与否决

- **OpenBookkeeping / 动物系 / 容器系命名**：分别因冗长或撞名与品味被用户否决。
- **借改名窗口同步更换 `com.zhangheng.ledger` 或备份前缀**：导致存量数据目录与受管备份脱离管理，得不偿失，否决。
