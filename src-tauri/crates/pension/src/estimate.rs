use chrono::{Datelike, NaiveDate};
use ledger_infra::error::{AppError, Result};

use super::model::{DelayedFulfillmentReference, PensionEstimate, PensionProfileInput};
use super::rules::{
    format_year_month, min_contribution_months, parse_year_month, payment_divisor_months,
    statutory_retirement_schedule, year_month_index,
};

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
    if !input.contributed_years.is_finite() || !(0.0..=60.0).contains(&input.contributed_years) {
        return Err(AppError::coded(
            "pension.invalid-contributed-years",
            "已累计缴费年限须在 0 到 60 年之间",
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
    validate_rate(input.personal_savings_pre_return_rate)?;
    Ok((birth_year, birth_month))
}

struct AccumulationState {
    account_cents: f64,
    wage_cents: f64,
    base_cents: f64,
}

fn step_months(
    state: &mut AccumulationState,
    months: i32,
    contribute: bool,
    r_wage_m: f64,
    r_base_m: f64,
    r_acct_m: f64,
) -> f64 {
    let mut index_sum = 0.0;
    for _ in 0..months {
        if contribute {
            let idx_k = (state.base_cents / state.wage_cents).clamp(0.6, 3.0);
            let deposit = idx_k * state.wage_cents * 0.08;
            state.account_cents = state.account_cents * (1.0 + r_acct_m) + deposit;
            index_sum += idx_k;
        } else {
            state.account_cents *= 1.0 + r_acct_m;
        }
        state.wage_cents *= 1.0 + r_wage_m;
        state.base_cents *= 1.0 + r_base_m;
    }
    index_sum
}

fn round_cents(value: f64) -> i64 {
    value.round() as i64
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

pub fn estimate_pension(input: &PensionProfileInput, as_of: NaiveDate) -> Result<PensionEstimate> {
    let (birth_year, birth_month) = validate_input(input)?;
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

    let future_index_sum = step_months(
        &mut state,
        months_to_retirement,
        input.continue_contributing,
        r_wage_m,
        r_base_m,
        r_acct_m,
    );

    let future_contrib_years = if input.continue_contributing {
        f64::from(months_to_retirement) / 12.0
    } else {
        0.0
    };
    let total_years = input.contributed_years + future_contrib_years;
    let combined_avg_index = if total_years <= 0.0 {
        0.0
    } else if !input.continue_contributing || months_to_retirement == 0 {
        hist_index
    } else {
        ((input.contributed_years * hist_index) + (future_index_sum / 12.0)) / total_years
    };

    let projected_avg_wage = (input.local_avg_wage_cents as f64)
        * (1.0 + input.wage_growth_rate).powf(f64::from(months_to_retirement) / 12.0);
    let shortfall_years = (schedule.min_contribution_years - total_years).max(0.0);
    let insufficient_contribution_years = shortfall_years > 1e-6;

    let discount = if already_retired {
        1.0
    } else {
        (1.0 + input.inflation_rate).powf(f64::from(months_to_retirement) / 12.0)
    };

    let life_expectancy_total_months = input.life_expectancy_age * 12;
    let life_expectancy_not_greater_than_retirement =
        effective_age_total_months >= life_expectancy_total_months;
    let personal_savings_payout_months =
        (life_expectancy_total_months - effective_age_total_months).max(0);

    let (
        current_personal_savings_cents,
        projected_personal_savings_cents,
        personal_savings_monthly_nominal_cents,
        personal_savings_monthly_pv_cents,
    ) = if input.personal_savings_enabled {
        let current = input.personal_savings_manual_balance_cents;
        let r_pre_m = (1.0 + input.personal_savings_pre_return_rate).powf(1.0 / 12.0) - 1.0;
        let mut savings = current as f64;
        for _ in 0..months_to_retirement {
            savings = savings * (1.0 + r_pre_m)
                + (input.personal_savings_monthly_contribution_cents as f64);
        }
        let projected = round_cents(savings);
        let ps_nom = if life_expectancy_not_greater_than_retirement {
            0.0
        } else {
            monthly_pmt(
                savings,
                input.post_retirement_return_rate,
                personal_savings_payout_months,
            )
        };
        let ps_nom_cents = round_cents(ps_nom);
        let ps_pv_cents = if already_retired {
            ps_nom_cents
        } else {
            round_cents(ps_nom / discount)
        };
        (current, projected, ps_nom_cents, ps_pv_cents)
    } else {
        (0, 0, 0, 0)
    };

    let (
        projected_personal_account_cents,
        basic_pension_base_nominal_cents,
        basic_pension_personal_nominal_cents,
        basic_pension_nominal_cents,
        basic_pension_base_pv_cents,
        basic_pension_personal_pv_cents,
        basic_pension_pv_cents,
        out_shortfall_years,
        delayed_fulfillment,
    ) = if !insufficient_contribution_years {
        let base_nom = projected_avg_wage * (1.0 + combined_avg_index) / 2.0 * total_years * 0.01;
        let personal_nom = state.account_cents / f64::from(schedule.divisor_months);

        let base_nom_cents = round_cents(base_nom);
        let personal_nom_cents = round_cents(personal_nom);
        let basic_nom_cents = base_nom_cents + personal_nom_cents;

        let base_pv_cents = if already_retired {
            base_nom_cents
        } else {
            round_cents(base_nom / discount)
        };
        let personal_pv_cents = if already_retired {
            personal_nom_cents
        } else {
            round_cents(personal_nom / discount)
        };
        let basic_pv_cents = base_pv_cents + personal_pv_cents;

        (
            round_cents(state.account_cents),
            base_nom_cents,
            personal_nom_cents,
            basic_nom_cents,
            base_pv_cents,
            personal_pv_cents,
            basic_pv_cents,
            0.0,
            None,
        )
    } else {
        let account_at_retirement_cents = round_cents(state.account_cents);
        let base_delayed_ret_idx = effective_ret_idx.max(as_of_idx);
        let mut shortfall_months: i32 = 1;
        loop {
            let candidate_ret_year = (base_delayed_ret_idx + shortfall_months).div_euclid(12);
            let required_months = f64::from(min_contribution_months(candidate_ret_year));
            if total_years * 12.0 + f64::from(shortfall_months) + 1e-6 >= required_months {
                break;
            }
            shortfall_months += 1;
        }
        let extra_index_sum = step_months(
            &mut state,
            shortfall_months,
            true,
            r_wage_m,
            r_base_m,
            r_acct_m,
        );
        let delayed_total_years = total_years + f64::from(shortfall_months) / 12.0;
        let delayed_combined_index = if total_years <= 0.0 {
            (extra_index_sum / 12.0) / delayed_total_years
        } else {
            ((total_years * combined_avg_index) + (extra_index_sum / 12.0)) / delayed_total_years
        };
        let delayed_ret_idx = base_delayed_ret_idx + shortfall_months;
        let delayed_age_total_months = delayed_ret_idx - birth_idx;
        let delayed_age_years = delayed_age_total_months / 12;
        let delayed_divisor = payment_divisor_months(delayed_age_years);
        let total_forward_months = months_to_retirement + shortfall_months;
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

        (
            account_at_retirement_cents,
            0,
            0,
            0,
            0,
            0,
            0,
            shortfall_years,
            Some(DelayedFulfillmentReference {
                shortfall_years: f64::from(shortfall_months) / 12.0,
                delayed_retirement_year_month: format_year_month(delayed_ret_idx),
                delayed_retirement_age_years: delayed_age_years,
                delayed_retirement_age_months: delayed_age_total_months % 12,
                divisor_months: delayed_divisor,
                basic_pension_nominal_cents: ref_nom_cents,
                basic_pension_pv_cents: ref_pv_cents,
            }),
        )
    };

    let total_monthly_nominal_cents =
        basic_pension_nominal_cents + personal_savings_monthly_nominal_cents;
    let total_monthly_pv_cents = basic_pension_pv_cents + personal_savings_monthly_pv_cents;

    let (basic_pension_base_share, basic_pension_personal_share, personal_savings_share) =
        if total_monthly_nominal_cents <= 0 {
            (0.0, 0.0, 0.0)
        } else {
            let total_f = total_monthly_nominal_cents as f64;
            (
                basic_pension_base_nominal_cents as f64 / total_f,
                basic_pension_personal_nominal_cents as f64 / total_f,
                personal_savings_monthly_nominal_cents as f64 / total_f,
            )
        };

    Ok(PensionEstimate {
        schedule,
        already_retired,
        months_to_retirement,
        derived_current_index,
        combined_avg_index,
        total_contributed_years_at_retirement: total_years,
        projected_local_avg_wage_cents: round_cents(projected_avg_wage),
        projected_personal_account_cents,
        basic_pension_base_nominal_cents,
        basic_pension_personal_nominal_cents,
        basic_pension_nominal_cents,
        basic_pension_base_pv_cents,
        basic_pension_personal_pv_cents,
        basic_pension_pv_cents,
        insufficient_contribution_years,
        shortfall_years: out_shortfall_years,
        delayed_fulfillment,
        current_contributed_years: input.contributed_years,
        current_personal_account_cents: input.personal_account_balance_cents,
        personal_savings_enabled: input.personal_savings_enabled,
        life_expectancy_age: input.life_expectancy_age,
        personal_savings_payout_months,
        life_expectancy_not_greater_than_retirement,
        current_personal_savings_cents,
        projected_personal_savings_cents,
        personal_savings_monthly_nominal_cents,
        personal_savings_monthly_pv_cents,
        total_monthly_nominal_cents,
        total_monthly_pv_cents,
        basic_pension_base_share,
        basic_pension_personal_share,
        personal_savings_share,
    })
}
