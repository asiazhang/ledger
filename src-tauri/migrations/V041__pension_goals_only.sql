-- V041：养老规划收口为仅关联储蓄目标（spec #2484 / ADR-0146 修订决策 3）。
--
-- V039 已随 v0.12.0 发布，bound_account_ids 直绑真实账户的路径就地删列演化；
-- 存量档案当前无用户，不自动创建迁移目标，旧载荷中的直绑清单在回放与读取时丢弃。

ALTER TABLE pension_profile DROP COLUMN bound_account_ids;
