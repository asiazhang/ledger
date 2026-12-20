-- V041：养老规划收口为仅关联储蓄目标（spec #2484 / ADR-0146 修订决策 3）。
--
-- V039 已随 v0.12.0 发布，bound_account_ids 直绑真实账户的路径就地删列演化；
-- 存量档案当前无用户，不自动创建迁移目标。旧直绑清单只转存为
-- legacy_bound_account_ids 提示标记列（非空时读取面暴露、养老设置页提示
-- 用户手动改绑攒钱目标，保存新档案后清除）；历史 op 回放的非空
-- bound_account_ids 同样写入该标记。

ALTER TABLE pension_profile ADD COLUMN legacy_bound_account_ids TEXT NOT NULL DEFAULT '[]';

UPDATE pension_profile
SET legacy_bound_account_ids = bound_account_ids
WHERE bound_account_ids IS NOT NULL
  AND bound_account_ids <> '[]'
  AND bound_account_ids <> '';

ALTER TABLE pension_profile DROP COLUMN bound_account_ids;
