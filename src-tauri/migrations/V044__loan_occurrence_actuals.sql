-- V044: 贷款期次实扣金额（spec #2580 / ticket #2584）
-- pay_occurrence 允许实扣微调（actual_payment/interest 可偏离计划值），
-- 实扣落账时把两腿的实际金额记入本两列（NULL = 未落账或落账于本列之前）；
-- 对账探测以实扣为准判金额偏离（腿金额 != 实扣），无实扣时回退计划值，
-- 使合法微调不误报 amount_drift、交易页改单腿金额能被探测出来。
-- 发布边界：基线在 v0.12.0 tag 之后，本迁移为未发布的新增文件（V043 后续）。

ALTER TABLE loan_occurrences ADD COLUMN actual_payment_cents INTEGER;
ALTER TABLE loan_occurrences ADD COLUMN actual_interest_cents INTEGER;
