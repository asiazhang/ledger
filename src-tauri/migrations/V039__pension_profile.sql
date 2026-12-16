-- V039: 养老规划档案单例表（spec #2215 / issue #2216 / ADR-0146）
--
-- 每本账本至多一份养老档案（固定单例主键 id='default'），仅存原始输入参数、
-- 个人养老储蓄配置与绑定实体标识清单（JSON 数组）；一切估算结果纯实时派生、
-- 永不落库。金额字段统一以整数分存储，比率为小数表达；零存量表重建、零 CHECK
-- 变更、零外键约束（绑定实体软删时由应用层标红提示并置贡献为 0，不阻断删改）。
-- 已累计缴费以月（INTEGER）存储：社保记录的原生粒度；未发布窗口内由年（REAL）
-- 就地改为月，本地已跑过旧版 V039 的开发库需重建库（V034 同先例）。
-- 未来缴费由二值 continue_contributing 改为两段式（#2257）：停止就业年月
-- employment_end_year_month（该月起切换，为空表示一直按在职基数缴到退休）与
-- flexible_contribution_index（切换后灵活就业缴费指数，为空表示切换后停缴），
-- 同属未发布窗口内就地重写，跑过旧版 V039 的开发库需删表重跑本迁移。
-- 支出覆盖率基数（2026-12-13）：删除当前月收入与目标退休月开支两列，改为单列
-- pre_retirement_monthly_expense_cents（退休前月支出预估），同属未发布窗口。
-- 参保城市编码（#2262）：新增可空列 city_code，记录「参保城市参考」快填来源
-- （前端内置参考表的城市编码），用于编辑已完成档案时回显；NULL 表示从未使用
-- 快填或已清空。社平工资录入值 local_avg_wage_cents 仍为估算唯一依据，该列不
-- 参与任何估算；同属未发布窗口内就地增列，跑过旧版 V039 的开发库需删表重跑本迁移。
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
