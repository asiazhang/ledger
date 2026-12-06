use ledger_infra::error::{AppError, Result};

use super::model::{ParticipantCategory, StatutoryRetirementSchedule};

const DIVISOR_TABLE_40_TO_70: [i32; 31] = [
    233, 230, 226, 223, 220, 216, 212, 208, 204, 199, 195, 190, 185, 180, 175, 170, 164, 158, 152,
    145, 139, 132, 125, 117, 109, 101, 93, 84, 75, 65, 56,
];

pub fn parse_year_month(ym: &str) -> Result<(i32, i32)> {
    let bytes = ym.as_bytes();
    if bytes.len() != 7 || bytes[4] != b'-' {
        return Err(AppError::coded(
            "pension.invalid-birth-year-month",
            "出生年月格式须为 YYYY-MM",
        ));
    }
    let year: i32 = ym[0..4].parse().map_err(|_| {
        AppError::coded(
            "pension.invalid-birth-year-month",
            "出生年月格式须为 YYYY-MM",
        )
    })?;
    let month: i32 = ym[5..7].parse().map_err(|_| {
        AppError::coded(
            "pension.invalid-birth-year-month",
            "出生年月格式须为 YYYY-MM",
        )
    })?;
    if !(1900..=2100).contains(&year) || !(1..=12).contains(&month) {
        return Err(AppError::coded(
            "pension.invalid-birth-year-month",
            "出生年月超出有效范围",
        ));
    }
    Ok((year, month))
}

pub fn year_month_index(year: i32, month: i32) -> i32 {
    year * 12 + (month - 1)
}

pub fn format_year_month(month_index: i32) -> String {
    let year = month_index.div_euclid(12);
    let month = month_index.rem_euclid(12) + 1;
    format!("{year:04}-{month:02}")
}

pub fn statutory_retirement_age_total_months(
    birth_year: i32,
    birth_month: i32,
    category: ParticipantCategory,
) -> i32 {
    let birth_idx = year_month_index(birth_year, birth_month);
    match category {
        ParticipantCategory::Male => {
            let start = year_month_index(1965, 1);
            if birth_idx < start {
                720
            } else {
                720 + ((birth_idx - start) / 4 + 1).min(36)
            }
        }
        ParticipantCategory::Female55 => {
            let start = year_month_index(1970, 1);
            if birth_idx < start {
                660
            } else {
                660 + ((birth_idx - start) / 4 + 1).min(36)
            }
        }
        ParticipantCategory::Female50 => {
            let start = year_month_index(1975, 1);
            if birth_idx < start {
                600
            } else {
                600 + ((birth_idx - start) / 2 + 1).min(60)
            }
        }
    }
}

pub fn min_contribution_months(retirement_year: i32) -> i32 {
    if retirement_year <= 2029 {
        180
    } else {
        (180 + (retirement_year - 2029) * 6).min(240)
    }
}

pub fn payment_divisor_months(age_years: i32) -> i32 {
    let idx = (age_years.clamp(40, 70) - 40) as usize;
    DIVISOR_TABLE_40_TO_70[idx]
}

pub fn statutory_retirement_schedule(
    birth_year: i32,
    birth_month: i32,
    category: ParticipantCategory,
    retirement_age_override: Option<i32>,
) -> StatutoryRetirementSchedule {
    let birth_idx = year_month_index(birth_year, birth_month);
    let statutory_total_months =
        statutory_retirement_age_total_months(birth_year, birth_month, category);
    let statutory_ret_idx = birth_idx + statutory_total_months;
    let effective_total_months = retirement_age_override
        .map(|years| years * 12)
        .unwrap_or(statutory_total_months);
    let effective_ret_idx = birth_idx + effective_total_months;
    let effective_ret_year = effective_ret_idx.div_euclid(12);
    let effective_age_years = effective_total_months / 12;
    let divisor_months = payment_divisor_months(effective_age_years);
    let min_contribution_years = f64::from(min_contribution_months(effective_ret_year)) / 12.0;

    StatutoryRetirementSchedule {
        statutory_age_years: statutory_total_months / 12,
        statutory_age_months: statutory_total_months % 12,
        statutory_retirement_year_month: format_year_month(statutory_ret_idx),
        effective_age_years,
        effective_age_months: effective_total_months % 12,
        effective_retirement_year_month: format_year_month(effective_ret_idx),
        is_overridden: retirement_age_override.is_some(),
        min_contribution_years,
        divisor_months,
    }
}
