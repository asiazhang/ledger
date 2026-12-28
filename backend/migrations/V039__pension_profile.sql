-- V039: 养老规划档案单例表（spec #2215 / issue #2216 / ADR-0146）
--
-- 每本账本至多一份养老档案（固定单例主键 id='default'），仅存原始输入参数、
-- 个人养老储蓄配置与绑定实体标识清单（JSON 数组）；估算结果实时派生、永不落库。
-- 金额以整数分存储，比率为小数；零外键约束（绑定实体软删时应用层标红并置贡献为 0）。
-- 未发布窗口内曾就地调整列结构（累计缴费改月、两段式缴费、支出覆盖率基数、city_code），
-- 跑过早期开发版的本地库需删表重跑；最终字段口径见 ADR-0146。
CREATE TABLE IF NOT EXISTS pension_profile (
    id                                          TEXT PRIMARY KEY CHECK(id = 'default'),
    birth_year_month                            TEXT NOT NULL,
    category                                    TEXT NOT NULL CHECK(category IN ('male', 'female_55', 'female_50')),
    contributed_months                          INTEGER NOT NULL,
    personal_account_balance_cents              INTEGER NOT NULL,
    current_contribution_base_cents             INTEGER NOT NULL,
    local_avg_wage_cents                        INTEGER NOT NULL,
    city_code                                   TEXT,
    employment_end_year_month                   TEXT,
    flexible_contribution_index                 REAL,
    retirement_age_override                     INTEGER,
    wage_growth_rate                            REAL NOT NULL DEFAULT 0.04,
    base_growth_rate                            REAL NOT NULL DEFAULT 0.04,
    account_interest_rate                       REAL NOT NULL DEFAULT 0.03,
    historical_avg_index                        REAL,
    inflation_rate                              REAL NOT NULL DEFAULT 0.025,
    life_expectancy_age                         INTEGER NOT NULL DEFAULT 85,
    post_retirement_return_rate                 REAL NOT NULL DEFAULT 0.02,
    personal_savings_enabled                    INTEGER NOT NULL DEFAULT 0 CHECK(personal_savings_enabled IN (0, 1)),
    personal_savings_source                     TEXT NOT NULL DEFAULT 'manual' CHECK(personal_savings_source IN ('manual', 'bound', 'investable_assets')),
    personal_savings_manual_balance_cents       INTEGER NOT NULL DEFAULT 0,
    personal_savings_monthly_contribution_cents INTEGER NOT NULL DEFAULT 0,
    personal_savings_pre_return_rate            REAL NOT NULL DEFAULT 0.05,
    bound_account_ids                           TEXT NOT NULL DEFAULT '[]',
    bound_goal_ids                              TEXT NOT NULL DEFAULT '[]',
    monthly_contribution_override_cents         INTEGER,
    pre_retirement_monthly_expense_cents        INTEGER,
    version                                     INTEGER NOT NULL DEFAULT 1,
    device_id                                   TEXT NOT NULL,
    created_at                                  TEXT NOT NULL,
    updated_at                                  TEXT NOT NULL
);
