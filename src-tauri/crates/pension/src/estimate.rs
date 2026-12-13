use chrono::{Datelike, NaiveDate};
use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::{AppError, Result};
use rusqlite::Connection;

use super::model::{
    BoundEntityStatus, DelayedFulfillmentReference, PensionEstimate, PensionProfileInput,
    ReplacementRateTier,
};
use super::rules::{
    format_year_month, min_contribution_months, parse_year_month, payment_divisor_months,
    statutory_retirement_schedule, year_month_index,
};
use super::source::resolve_personal_savings_source;

fn validate_rate(rate: f64) -> Result<()> {
    if !rate.is_finite() || !(-0.5..=0.5).contains(&rate) {
        return Err(AppError::coded(
            "pension.invalid-rate",
            "假设利率或增长率须在 -50% 到 50% 之间",
        ));
    }
    Ok(())
}

pub fn validate_input(input: &PensionProfileInput) -> Result<(i32, i32)> {
    let (birth_year, birth_month) = parse_year_month(&input.birth_year_month)?;
    if !(0..=720).contains(&input.contributed_months) {
        return Err(AppError::coded(
            "pension.invalid-contributed-months",
            "已累计缴费月数须在 0 到 720 个月之间",
        ));
    }
    if input.personal_account_balance_cents < 0 {
        return Err(AppError::coded(
            "pension.invalid-personal-account-balance",
            "个人账户当前余额不能为负数",
        ));
    }
    if input.current_contribution_base_cents < 0 {
        return Err(AppError::coded(
            "pension.invalid-contribution-base",
            "当前月缴费基数不能为负数",
        ));
    }
    if input.local_avg_wage_cents <= 0 {
        return Err(AppError::coded(
            "pension.invalid-local-avg-wage",
            "当地当前社平工资必须大于 0",
        ));
    }
    if let Some(age) = input.retirement_age_override
        && !(40..=70).contains(&age)
    {
        return Err(AppError::coded(
            "pension.invalid-retirement-age",
            "弹性退休年龄须在 40 到 70 岁之间",
        ));
    }
    validate_rate(input.wage_growth_rate)?;
    validate_rate(input.base_growth_rate)?;
    validate_rate(input.account_interest_rate)?;
    validate_rate(input.inflation_rate)?;
    if let Some(idx) = input.historical_avg_index
        && (!idx.is_finite() || !(0.6..=3.0).contains(&idx))
    {
        return Err(AppError::coded(
            "pension.invalid-historical-index",
            "历史平均缴费指数须在 0.6 到 3.0 之间",
        ));
    }
    if let Some(idx) = input.flexible_contribution_index
        && (!idx.is_finite() || !(0.6..=3.0).contains(&idx))
    {
        return Err(AppError::coded(
            "pension.invalid-flexible-index",
            "灵活就业缴费指数须在 0.6 到 3.0 之间",
        ));
    }
    if input.flexible_contribution_index.is_some() && input.employment_end_year_month.is_none() {
        return Err(AppError::coded(
            "pension.flexible-index-requires-employment-end",
            "填写灵活就业缴费指数前须先填写停止就业年月",
        ));
    }
    if let Some(end_ym) = &input.employment_end_year_month {
        let (end_year, end_month) = parse_year_month(end_ym).map_err(|_| {
            AppError::coded(
                "pension.invalid-employment-end-year-month",
                "停止就业年月须为 YYYY-MM 格式",
            )
        })?;
        let schedule = statutory_retirement_schedule(
            birth_year,
            birth_month,
            input.category,
            input.retirement_age_override,
        );
        let effective_total_months =
            schedule.effective_age_years * 12 + schedule.effective_age_months;
        let effective_ret_idx = year_month_index(birth_year, birth_month) + effective_total_months;
        if year_month_index(end_year, end_month) > effective_ret_idx {
            return Err(AppError::coded(
                "pension.employment-end-after-retirement",
                "停止就业年月不能晚于预计退休年月",
            ));
        }
    }
    if !(40..=120).contains(&input.life_expectancy_age) {
        return Err(AppError::coded(
            "pension.invalid-life-expectancy",
            "预期寿命须在 40 到 120 岁之间",
        ));
    }
    validate_rate(input.post_retirement_return_rate)?;
    if input.personal_savings_manual_balance_cents < 0 {
        return Err(AppError::coded(
            "pension.invalid-personal-savings-balance",
            "已有个人养老储蓄不能为负数",
        ));
    }
    if input.personal_savings_monthly_contribution_cents < 0 {
        return Err(AppError::coded(
            "pension.invalid-personal-savings-contribution",
            "退休前每月持续存入不能为负数",
        ));
    }
    if let Some(override_cents) = input.monthly_contribution_override_cents
        && override_cents < 0
    {
        return Err(AppError::coded(
            "pension.invalid-personal-savings-contribution",
            "退休前每月持续存入不能为负数",
        ));
    }
    validate_rate(input.personal_savings_pre_return_rate)?;
    if let Some(income) = input.pre_retirement_monthly_income_cents
        && income < 0
    {
        return Err(AppError::coded(
            "pension.invalid-pre-retirement-income",
            "当前月收入不能为负数",
        ));
    }
    if let Some(expense) = input.target_monthly_expense_cents
        && expense < 0
    {
        return Err(AppError::coded(
            "pension.invalid-target-expense",
            "目标退休月开支不能为负数",
        ));
    }
    Ok((birth_year, birth_month))
}

struct AccumulationState {
    account_cents: f64,
    wage_cents: f64,
    base_cents: f64,
}

#[derive(Clone, Copy)]
enum ContributionMode {
    Employed,
    Flexible(f64),
    Stopped,
}

fn step_months(
    state: &mut AccumulationState,
    months: i32,
    mode: ContributionMode,
    r_wage_m: f64,
    r_base_m: f64,
    r_acct_m: f64,
) -> f64 {
    let mut index_sum = 0.0;
    for _ in 0..months {
        match mode {
            ContributionMode::Employed => {
                let idx_k = (state.base_cents / state.wage_cents).clamp(0.6, 3.0);
                let deposit = idx_k * state.wage_cents * 0.08;
                state.account_cents = state.account_cents * (1.0 + r_acct_m) + deposit;
                index_sum += idx_k;
            }
            ContributionMode::Flexible(idx_k) => {
                let deposit = idx_k * state.wage_cents * 0.08;
                state.account_cents = state.account_cents * (1.0 + r_acct_m) + deposit;
                index_sum += idx_k;
            }
            ContributionMode::Stopped => {
                state.account_cents *= 1.0 + r_acct_m;
            }
        }
        state.wage_cents *= 1.0 + r_wage_m;
        state.base_cents *= 1.0 + r_base_m;
    }
    index_sum
}

fn round_cents(value: f64) -> i64 {
    value.round() as i64
}

fn pv_cents(nominal: f64, nominal_cents: i64, discount: f64, already_retired: bool) -> i64 {
    if already_retired {
        nominal_cents
    } else {
        round_cents(nominal / discount)
    }
}

fn monthly_pmt(principal: f64, annual_rate: f64, months: i32) -> f64 {
    if months <= 0 || principal <= 0.0 {
        return 0.0;
    }
    let r_m = (1.0 + annual_rate).powf(1.0 / 12.0) - 1.0;
    if r_m.abs() < 1e-12 {
        return principal / f64::from(months);
    }
    principal * r_m / (1.0 - (1.0 + r_m).powi(-months))
}

fn pv_of_pmt(pmt: f64, annual_rate: f64, months: i32) -> f64 {
    if months <= 0 || pmt <= 0.0 {
        return 0.0;
    }
    let r_m = (1.0 + annual_rate).powf(1.0 / 12.0) - 1.0;
    if r_m.abs() < 1e-12 {
        return pmt * f64::from(months);
    }
    pmt * (1.0 - (1.0 + r_m).powi(-months)) / r_m
}

struct PersonalSavingsOutcome {
    payout_months: i32,
    life_expectancy_not_greater_than_retirement: bool,
    current_cents: i64,
    derived_bound_monthly_cents: i64,
    effective_monthly_cents: i64,
    unpriced_holdings_count: i64,
    bound_account_statuses: Vec<BoundEntityStatus>,
    bound_goal_statuses: Vec<BoundEntityStatus>,
    projected_cents: i64,
    monthly_nominal_cents: i64,
    monthly_pv_cents: i64,
}

fn compute_personal_savings(
    conn: &Connection,
    input: &PensionProfileInput,
    months_to_retirement: i32,
    already_retired: bool,
    discount: f64,
    payout_start_idx: i32,
    life_expectancy_idx: i32,
) -> Result<PersonalSavingsOutcome> {
    let life_expectancy_not_greater_than_retirement = payout_start_idx >= life_expectancy_idx;
    let payout_months = (life_expectancy_idx - payout_start_idx).max(0);
    let resolved = resolve_personal_savings_source(conn, input)?;
    if !input.personal_savings_enabled {
        return Ok(PersonalSavingsOutcome {
            payout_months,
            life_expectancy_not_greater_than_retirement,
            current_cents: 0,
            derived_bound_monthly_cents: 0,
            effective_monthly_cents: 0,
            unpriced_holdings_count: 0,
            bound_account_statuses: Vec::new(),
            bound_goal_statuses: Vec::new(),
            projected_cents: 0,
            monthly_nominal_cents: 0,
            monthly_pv_cents: 0,
        });
    }

    let current_cents = resolved.current_balance_cny_cents;
    let effective_monthly_cents = resolved.effective_monthly_cny_cents;
    let r_pre_m = (1.0 + input.personal_savings_pre_return_rate).powf(1.0 / 12.0) - 1.0;
    let mut savings = current_cents as f64;
    for _ in 0..months_to_retirement {
        savings = savings * (1.0 + r_pre_m) + (effective_monthly_cents as f64);
    }
    let projected_cents = round_cents(savings);
    let ps_nom = if life_expectancy_not_greater_than_retirement {
        0.0
    } else {
        monthly_pmt(savings, input.post_retirement_return_rate, payout_months)
    };
    let monthly_nominal_cents = round_cents(ps_nom);
    let monthly_pv_cents = pv_cents(ps_nom, monthly_nominal_cents, discount, already_retired);

    Ok(PersonalSavingsOutcome {
        payout_months,
        life_expectancy_not_greater_than_retirement,
        current_cents,
        derived_bound_monthly_cents: resolved.derived_bound_monthly_cny_cents,
        effective_monthly_cents,
        unpriced_holdings_count: resolved.unpriced_holdings_count,
        bound_account_statuses: resolved.bound_account_statuses,
        bound_goal_statuses: resolved.bound_goal_statuses,
        projected_cents,
        monthly_nominal_cents,
        monthly_pv_cents,
    })
}

struct BasicPensionOutcome {
    projected_personal_account_cents: i64,
    base_nominal_cents: i64,
    personal_nominal_cents: i64,
    nominal_cents: i64,
    base_pv_cents: i64,
    personal_pv_cents: i64,
    pv_cents: i64,
    shortfall_months: i32,
    delayed_fulfillment: Option<DelayedFulfillmentReference>,
}

pub fn estimate_pension(
    conn: &Connection,
    input: &PensionProfileInput,
    as_of: NaiveDate,
) -> Result<PensionEstimate> {
    let (birth_year, birth_month) = validate_input(input)?;
    ensure_transaction(conn, || {
        estimate_pension_within_tx(conn, input, as_of, birth_year, birth_month)
    })
}

fn estimate_pension_within_tx(
    conn: &Connection,
    input: &PensionProfileInput,
    as_of: NaiveDate,
    birth_year: i32,
    birth_month: i32,
) -> Result<PensionEstimate> {
    let schedule = statutory_retirement_schedule(
        birth_year,
        birth_month,
        input.category,
        input.retirement_age_override,
    );

    let birth_idx = year_month_index(birth_year, birth_month);
    let effective_age_total_months =
        schedule.effective_age_years * 12 + schedule.effective_age_months;
    let effective_ret_idx = birth_idx + effective_age_total_months;
    let as_of_idx = year_month_index(as_of.year(), as_of.month() as i32);
    let raw_months = effective_ret_idx - as_of_idx;
    let already_retired = raw_months <= 0;
    let months_to_retirement = raw_months.max(0);

    let derived_current_index = (input.current_contribution_base_cents as f64
        / input.local_avg_wage_cents as f64)
        .clamp(0.6, 3.0);
    let hist_index = input.historical_avg_index.unwrap_or(derived_current_index);

    let r_wage_m = (1.0 + input.wage_growth_rate).powf(1.0 / 12.0) - 1.0;
    let r_base_m = (1.0 + input.base_growth_rate).powf(1.0 / 12.0) - 1.0;
    let r_acct_m = (1.0 + input.account_interest_rate).powf(1.0 / 12.0) - 1.0;

    let mut state = AccumulationState {
        account_cents: input.personal_account_balance_cents as f64,
        wage_cents: input.local_avg_wage_cents as f64,
        base_cents: input.current_contribution_base_cents as f64,
    };

    let employment_end_idx = match &input.employment_end_year_month {
        Some(end_ym) => {
            let (end_year, end_month) = parse_year_month(end_ym)?;
            Some(year_month_index(end_year, end_month))
        }
        None => None,
    };
    let employed_months = match employment_end_idx {
        None => months_to_retirement,
        Some(end_idx) => (end_idx - as_of_idx).clamp(0, months_to_retirement),
    };
    let post_employment_months = months_to_retirement - employed_months;
    let post_employment_mode = match input.flexible_contribution_index {
        Some(idx) => ContributionMode::Flexible(idx),
        None => ContributionMode::Stopped,
    };
    let mut future_index_sum = step_months(
        &mut state,
        employed_months,
        ContributionMode::Employed,
        r_wage_m,
        r_base_m,
        r_acct_m,
    );
    future_index_sum += step_months(
        &mut state,
        post_employment_months,
        post_employment_mode,
        r_wage_m,
        r_base_m,
        r_acct_m,
    );

    let current_years = f64::from(input.contributed_months) / 12.0;
    let future_contrib_months = employed_months
        + if input.flexible_contribution_index.is_some() {
            post_employment_months
        } else {
            0
        };
    let total_months = input.contributed_months + future_contrib_months;
    let total_years = f64::from(total_months) / 12.0;
    let combined_avg_index = if total_years <= 0.0 {
        0.0
    } else {
        ((current_years * hist_index) + (future_index_sum / 12.0)) / total_years
    };

    let flexible_employment_monthly_cents_at_switch =
        match (employment_end_idx, input.flexible_contribution_index) {
            (Some(end_idx), Some(flex_idx)) => {
                let months_to_switch = (end_idx - as_of_idx).max(0);
                let wage_at_switch = (input.local_avg_wage_cents as f64)
                    * (1.0 + input.wage_growth_rate).powf(f64::from(months_to_switch) / 12.0);
                Some(round_cents(flex_idx * wage_at_switch * 0.20))
            }
            _ => None,
        };

    let projected_avg_wage = (input.local_avg_wage_cents as f64)
        * (1.0 + input.wage_growth_rate).powf(f64::from(months_to_retirement) / 12.0);
    let effective_ret_year = effective_ret_idx.div_euclid(12);
    let shortfall_months = (min_contribution_months(effective_ret_year) - total_months).max(0);
    let insufficient_contribution_years = shortfall_months > 0;

    let discount = if already_retired {
        1.0
    } else {
        (1.0 + input.inflation_rate).powf(f64::from(months_to_retirement) / 12.0)
    };

    let life_expectancy_idx = birth_idx + input.life_expectancy_age * 12;
    let payout_start_idx = effective_ret_idx.max(as_of_idx);
    let savings_outcome = compute_personal_savings(
        conn,
        input,
        months_to_retirement,
        already_retired,
        discount,
        payout_start_idx,
        life_expectancy_idx,
    )?;

    let basic_outcome = if !insufficient_contribution_years {
        let base_nom = projected_avg_wage * (1.0 + combined_avg_index) / 2.0 * total_years * 0.01;
        let personal_nom = state.account_cents / f64::from(schedule.divisor_months);

        let base_nominal_cents = round_cents(base_nom);
        let personal_nominal_cents = round_cents(personal_nom);
        let nominal_cents = base_nominal_cents + personal_nominal_cents;

        let base_pv_cents = pv_cents(base_nom, base_nominal_cents, discount, already_retired);
        let personal_pv_cents = pv_cents(
            personal_nom,
            personal_nominal_cents,
            discount,
            already_retired,
        );
        let pv_cents = base_pv_cents + personal_pv_cents;

        BasicPensionOutcome {
            projected_personal_account_cents: round_cents(state.account_cents),
            base_nominal_cents,
            personal_nominal_cents,
            nominal_cents,
            base_pv_cents,
            personal_pv_cents,
            pv_cents,
            shortfall_months: 0,
            delayed_fulfillment: None,
        }
    } else {
        let account_at_retirement_cents = round_cents(state.account_cents);
        let mut extra_months: i32 = 1;
        loop {
            let candidate_ret_year = (payout_start_idx + extra_months).div_euclid(12);
            let required_months = min_contribution_months(candidate_ret_year);
            if total_months + extra_months >= required_months {
                break;
            }
            extra_months += 1;
        }
        let delayed_mode = if employment_end_idx.is_none() {
            ContributionMode::Employed
        } else {
            match input.flexible_contribution_index {
                Some(idx) => ContributionMode::Flexible(idx),
                None => ContributionMode::Flexible(0.6),
            }
        };
        let extra_index_sum = step_months(
            &mut state,
            extra_months,
            delayed_mode,
            r_wage_m,
            r_base_m,
            r_acct_m,
        );
        let delayed_total_years = total_years + f64::from(extra_months) / 12.0;
        let delayed_combined_index = if total_years <= 0.0 {
            (extra_index_sum / 12.0) / delayed_total_years
        } else {
            ((total_years * combined_avg_index) + (extra_index_sum / 12.0)) / delayed_total_years
        };
        let delayed_ret_idx = payout_start_idx + extra_months;
        let delayed_age_total_months = delayed_ret_idx - birth_idx;
        let delayed_age_years = delayed_age_total_months / 12;
        let delayed_divisor = payment_divisor_months(delayed_age_years);
        let total_forward_months = months_to_retirement + extra_months;
        let delayed_wage = (input.local_avg_wage_cents as f64)
            * (1.0 + input.wage_growth_rate).powf(f64::from(total_forward_months) / 12.0);
        let delayed_discount =
            (1.0 + input.inflation_rate).powf(f64::from(total_forward_months) / 12.0);

        let ref_base_nom =
            delayed_wage * (1.0 + delayed_combined_index) / 2.0 * delayed_total_years * 0.01;
        let ref_personal_nom = state.account_cents / f64::from(delayed_divisor);
        let ref_nom_cents = round_cents(ref_base_nom) + round_cents(ref_personal_nom);
        let ref_pv_cents = round_cents(ref_base_nom / delayed_discount)
            + round_cents(ref_personal_nom / delayed_discount);

        BasicPensionOutcome {
            projected_personal_account_cents: account_at_retirement_cents,
            base_nominal_cents: 0,
            personal_nominal_cents: 0,
            nominal_cents: 0,
            base_pv_cents: 0,
            personal_pv_cents: 0,
            pv_cents: 0,
            shortfall_months,
            delayed_fulfillment: Some(DelayedFulfillmentReference {
                shortfall_months: extra_months,
                delayed_retirement_year_month: format_year_month(delayed_ret_idx),
                delayed_retirement_age_years: delayed_age_years,
                delayed_retirement_age_months: delayed_age_total_months % 12,
                divisor_months: delayed_divisor,
                basic_pension_nominal_cents: ref_nom_cents,
                basic_pension_pv_cents: ref_pv_cents,
            }),
        }
    };

    let total_monthly_nominal_cents =
        basic_outcome.nominal_cents + savings_outcome.monthly_nominal_cents;
    let total_monthly_pv_cents = basic_outcome.pv_cents + savings_outcome.monthly_pv_cents;

    let (basic_pension_base_share, basic_pension_personal_share, personal_savings_share) =
        if total_monthly_nominal_cents <= 0 {
            (0.0, 0.0, 0.0)
        } else {
            let total_f = total_monthly_nominal_cents as f64;
            (
                basic_outcome.base_nominal_cents as f64 / total_f,
                basic_outcome.personal_nominal_cents as f64 / total_f,
                savings_outcome.monthly_nominal_cents as f64 / total_f,
            )
        };

    let (
        projected_pre_retirement_monthly_income_nominal_cents,
        projected_pre_retirement_monthly_income_pv_cents,
        basic_replacement_rate,
        total_replacement_rate,
        basic_replacement_tier,
        total_replacement_tier,
    ) = if let Some(income_cents) = input.pre_retirement_monthly_income_cents.filter(|&v| v > 0) {
        let growth = (1.0 + input.wage_growth_rate).powf(f64::from(months_to_retirement) / 12.0);
        let nom_f = (income_cents as f64) * growth;
        let nom_cents = round_cents(nom_f);
        let pv_c = pv_cents(nom_f, nom_cents, discount, already_retired);
        if nom_cents > 0 {
            let denom = nom_cents as f64;
            let basic_rate = basic_outcome.nominal_cents as f64 / denom;
            let total_rate = total_monthly_nominal_cents as f64 / denom;
            (
                Some(nom_cents),
                Some(pv_c),
                Some(basic_rate),
                Some(total_rate),
                Some(ReplacementRateTier::from_rate(basic_rate)),
                Some(ReplacementRateTier::from_rate(total_rate)),
            )
        } else {
            (None, None, None, None, None, None)
        }
    } else {
        (None, None, None, None, None, None)
    };

    let target_monthly_expense_pv_cents = input.target_monthly_expense_cents;
    let monthly_surplus_pv_cents =
        target_monthly_expense_pv_cents.map(|target| total_monthly_pv_cents - target);
    let (reserve_gap_pv_cents, reserve_gap_nominal_cents) = match monthly_surplus_pv_cents {
        Some(surplus) if surplus < 0 && savings_outcome.payout_months > 0 => {
            let gap_pv = (-surplus) as f64;
            let gap_nom = gap_pv * discount;
            (
                Some(round_cents(pv_of_pmt(
                    gap_pv,
                    input.post_retirement_return_rate,
                    savings_outcome.payout_months,
                ))),
                Some(round_cents(pv_of_pmt(
                    gap_nom,
                    input.post_retirement_return_rate,
                    savings_outcome.payout_months,
                ))),
            )
        }
        _ => (None, None),
    };

    Ok(PensionEstimate {
        schedule,
        already_retired,
        months_to_retirement,
        derived_current_index,
        combined_avg_index,
        total_contributed_months_at_retirement: total_months,
        projected_local_avg_wage_cents: round_cents(projected_avg_wage),
        projected_personal_account_cents: basic_outcome.projected_personal_account_cents,
        basic_pension_base_nominal_cents: basic_outcome.base_nominal_cents,
        basic_pension_personal_nominal_cents: basic_outcome.personal_nominal_cents,
        basic_pension_nominal_cents: basic_outcome.nominal_cents,
        basic_pension_base_pv_cents: basic_outcome.base_pv_cents,
        basic_pension_personal_pv_cents: basic_outcome.personal_pv_cents,
        basic_pension_pv_cents: basic_outcome.pv_cents,
        insufficient_contribution_years,
        shortfall_months: basic_outcome.shortfall_months,
        delayed_fulfillment: basic_outcome.delayed_fulfillment,
        current_contributed_months: input.contributed_months,
        current_personal_account_cents: input.personal_account_balance_cents,
        personal_savings_enabled: input.personal_savings_enabled,
        personal_savings_source: input.personal_savings_source,
        life_expectancy_age: input.life_expectancy_age,
        personal_savings_payout_months: savings_outcome.payout_months,
        life_expectancy_not_greater_than_retirement: savings_outcome
            .life_expectancy_not_greater_than_retirement,
        current_personal_savings_cents: savings_outcome.current_cents,
        derived_bound_monthly_contribution_cents: savings_outcome.derived_bound_monthly_cents,
        effective_personal_savings_monthly_contribution_cents: savings_outcome
            .effective_monthly_cents,
        unpriced_holdings_count: savings_outcome.unpriced_holdings_count,
        bound_account_statuses: savings_outcome.bound_account_statuses,
        bound_goal_statuses: savings_outcome.bound_goal_statuses,
        projected_personal_savings_cents: savings_outcome.projected_cents,
        personal_savings_monthly_nominal_cents: savings_outcome.monthly_nominal_cents,
        personal_savings_monthly_pv_cents: savings_outcome.monthly_pv_cents,
        total_monthly_nominal_cents,
        total_monthly_pv_cents,
        basic_pension_base_share,
        basic_pension_personal_share,
        personal_savings_share,
        projected_pre_retirement_monthly_income_nominal_cents,
        projected_pre_retirement_monthly_income_pv_cents,
        basic_replacement_rate,
        total_replacement_rate,
        basic_replacement_tier,
        total_replacement_tier,
        target_monthly_expense_pv_cents,
        monthly_surplus_pv_cents,
        reserve_gap_pv_cents,
        reserve_gap_nominal_cents,
        employment_end_year_month: input.employment_end_year_month.clone(),
        flexible_contribution_index: input.flexible_contribution_index,
        flexible_employment_monthly_cents_at_switch,
    })
}
