use ledger_infra::db::now_iso;
use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::{AppError, Result};
use ledger_sync_protocol::device::device_id;
use rusqlite::{Connection, OptionalExtension};

use super::estimate::validate_input;
use super::model::{
    ParticipantCategory, PensionProfile, PensionProfileInput, PensionProfileSnapshot,
};

const SINGLETON_ID: &str = "default";

const SELECT_SQL: &str = "\
    SELECT birth_year_month, category, contributed_years, \
           personal_account_balance_cents, current_contribution_base_cents, \
           local_avg_wage_cents, continue_contributing, retirement_age_override, \
           wage_growth_rate, base_growth_rate, account_interest_rate, \
           historical_avg_index, inflation_rate, \
           life_expectancy_age, post_retirement_return_rate, personal_savings_enabled, \
           personal_savings_manual_balance_cents, personal_savings_monthly_contribution_cents, \
           personal_savings_pre_return_rate, \
           pre_retirement_monthly_income_cents, target_monthly_expense_cents, \
           version, device_id, created_at, updated_at \
    FROM pension_profile WHERE id = ?1";

fn row_to_profile(row: &rusqlite::Row<'_>) -> rusqlite::Result<PensionProfile> {
    let raw_category: String = row.get(1)?;
    let category = ParticipantCategory::parse(&raw_category).ok_or_else(|| {
        rusqlite::Error::FromSqlConversionFailure(
            1,
            rusqlite::types::Type::Text,
            Box::new(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                format!("unknown pension category: {raw_category}"),
            )),
        )
    })?;
    let continue_contributing: i64 = row.get(6)?;
    let personal_savings_enabled: i64 = row.get(15)?;
    Ok(PensionProfile {
        birth_year_month: row.get(0)?,
        category,
        contributed_years: row.get(2)?,
        personal_account_balance_cents: row.get(3)?,
        current_contribution_base_cents: row.get(4)?,
        local_avg_wage_cents: row.get(5)?,
        continue_contributing: continue_contributing != 0,
        retirement_age_override: row.get(7)?,
        wage_growth_rate: row.get(8)?,
        base_growth_rate: row.get(9)?,
        account_interest_rate: row.get(10)?,
        historical_avg_index: row.get(11)?,
        inflation_rate: row.get(12)?,
        life_expectancy_age: row.get(13)?,
        post_retirement_return_rate: row.get(14)?,
        personal_savings_enabled: personal_savings_enabled != 0,
        personal_savings_manual_balance_cents: row.get(16)?,
        personal_savings_monthly_contribution_cents: row.get(17)?,
        personal_savings_pre_return_rate: row.get(18)?,
        pre_retirement_monthly_income_cents: row.get(19)?,
        target_monthly_expense_cents: row.get(20)?,
        version: row.get(21)?,
        device_id: row.get(22)?,
        created_at: row.get(23)?,
        updated_at: row.get(24)?,
    })
}

pub fn get_pension_profile(conn: &Connection) -> Result<Option<PensionProfile>> {
    conn.query_row(SELECT_SQL, rusqlite::params![SINGLETON_ID], row_to_profile)
        .optional()
        .map_err(AppError::from)
}

pub fn get_pension_profile_snapshot(conn: &Connection) -> Result<PensionProfileSnapshot> {
    ensure_transaction(conn, || {
        let profile = get_pension_profile(conn)?;
        let annual_total_cents = ledger_budget::annual_budget_total_cents(conn)?;
        let annual_budget_monthly_reference_cents =
            (annual_total_cents as f64 / 12.0).round() as i64;
        Ok(PensionProfileSnapshot {
            profile,
            annual_budget_monthly_reference_cents,
        })
    })
}

pub fn save_pension_profile(
    conn: &Connection,
    input: &PensionProfileInput,
) -> Result<PensionProfile> {
    validate_input(input)?;
    ensure_transaction(conn, || {
        let now = now_iso();
        let dev = device_id(conn)?;
        conn.execute(
            "INSERT INTO pension_profile ( \
                id, birth_year_month, category, contributed_years, \
                personal_account_balance_cents, current_contribution_base_cents, \
                local_avg_wage_cents, continue_contributing, retirement_age_override, \
                wage_growth_rate, base_growth_rate, account_interest_rate, \
                historical_avg_index, inflation_rate, \
                life_expectancy_age, post_retirement_return_rate, personal_savings_enabled, \
                personal_savings_manual_balance_cents, personal_savings_monthly_contribution_cents, \
                personal_savings_pre_return_rate, \
                pre_retirement_monthly_income_cents, target_monthly_expense_cents, \
                version, device_id, created_at, updated_at \
             ) VALUES ( \
                ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, \
                ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, 1, ?23, ?24, ?24 \
             ) \
             ON CONFLICT(id) DO UPDATE SET \
                birth_year_month = excluded.birth_year_month, \
                category = excluded.category, \
                contributed_years = excluded.contributed_years, \
                personal_account_balance_cents = excluded.personal_account_balance_cents, \
                current_contribution_base_cents = excluded.current_contribution_base_cents, \
                local_avg_wage_cents = excluded.local_avg_wage_cents, \
                continue_contributing = excluded.continue_contributing, \
                retirement_age_override = excluded.retirement_age_override, \
                wage_growth_rate = excluded.wage_growth_rate, \
                base_growth_rate = excluded.base_growth_rate, \
                account_interest_rate = excluded.account_interest_rate, \
                historical_avg_index = excluded.historical_avg_index, \
                inflation_rate = excluded.inflation_rate, \
                life_expectancy_age = excluded.life_expectancy_age, \
                post_retirement_return_rate = excluded.post_retirement_return_rate, \
                personal_savings_enabled = excluded.personal_savings_enabled, \
                personal_savings_manual_balance_cents = excluded.personal_savings_manual_balance_cents, \
                personal_savings_monthly_contribution_cents = excluded.personal_savings_monthly_contribution_cents, \
                personal_savings_pre_return_rate = excluded.personal_savings_pre_return_rate, \
                pre_retirement_monthly_income_cents = excluded.pre_retirement_monthly_income_cents, \
                target_monthly_expense_cents = excluded.target_monthly_expense_cents, \
                version = pension_profile.version + 1, \
                device_id = excluded.device_id, \
                updated_at = excluded.updated_at",
            rusqlite::params![
                SINGLETON_ID,
                input.birth_year_month,
                input.category.as_str(),
                input.contributed_years,
                input.personal_account_balance_cents,
                input.current_contribution_base_cents,
                input.local_avg_wage_cents,
                i64::from(input.continue_contributing),
                input.retirement_age_override,
                input.wage_growth_rate,
                input.base_growth_rate,
                input.account_interest_rate,
                input.historical_avg_index,
                input.inflation_rate,
                input.life_expectancy_age,
                input.post_retirement_return_rate,
                i64::from(input.personal_savings_enabled),
                input.personal_savings_manual_balance_cents,
                input.personal_savings_monthly_contribution_cents,
                input.personal_savings_pre_return_rate,
                input.pre_retirement_monthly_income_cents,
                input.target_monthly_expense_cents,
                dev,
                now,
            ],
        )?;
        get_pension_profile(conn)?.ok_or_else(|| AppError::Db("养老档案保存后读取失败".to_string()))
    })
}
