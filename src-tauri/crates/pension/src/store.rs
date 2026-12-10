use ledger_infra::db::now_iso;
use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::{AppError, Result};
use ledger_sync_protocol::device::device_id;
use rusqlite::{Connection, OptionalExtension};

use super::command::{PensionProfileCommand, record_local};
use super::estimate::validate_input;
use super::model::{
    ParticipantCategory, PensionProfile, PensionProfileInput, PensionProfileSnapshot,
    PersonalSavingsSource,
};
use super::source::{dedup_ids, validate_bound_accounts};

pub(crate) const SINGLETON_ID: &str = "default";

const SELECT_SQL: &str = "\
    SELECT birth_year_month, category, contributed_years, \
           personal_account_balance_cents, current_contribution_base_cents, \
           local_avg_wage_cents, continue_contributing, retirement_age_override, \
           wage_growth_rate, base_growth_rate, account_interest_rate, \
           historical_avg_index, inflation_rate, \
           life_expectancy_age, post_retirement_return_rate, personal_savings_enabled, \
           personal_savings_source, personal_savings_manual_balance_cents, \
           personal_savings_monthly_contribution_cents, personal_savings_pre_return_rate, \
           bound_account_ids, bound_goal_ids, monthly_contribution_override_cents, \
           pre_retirement_monthly_income_cents, target_monthly_expense_cents, \
           version, device_id, created_at, updated_at \
    FROM pension_profile WHERE id = ?1";

fn parse_id_list(raw: &str, col: usize) -> rusqlite::Result<Vec<String>> {
    serde_json::from_str::<Vec<String>>(raw).map_err(|err| {
        rusqlite::Error::FromSqlConversionFailure(col, rusqlite::types::Type::Text, Box::new(err))
    })
}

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
    let raw_source: String = row.get(16)?;
    let personal_savings_source = PersonalSavingsSource::parse(&raw_source).ok_or_else(|| {
        rusqlite::Error::FromSqlConversionFailure(
            16,
            rusqlite::types::Type::Text,
            Box::new(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                format!("unknown personal savings source: {raw_source}"),
            )),
        )
    })?;
    let raw_bound_accounts: String = row.get(20)?;
    let raw_bound_goals: String = row.get(21)?;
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
        personal_savings_source,
        personal_savings_manual_balance_cents: row.get(17)?,
        personal_savings_monthly_contribution_cents: row.get(18)?,
        personal_savings_pre_return_rate: row.get(19)?,
        bound_account_ids: parse_id_list(&raw_bound_accounts, 20)?,
        bound_goal_ids: parse_id_list(&raw_bound_goals, 21)?,
        monthly_contribution_override_cents: row.get(22)?,
        pre_retirement_monthly_income_cents: row.get(23)?,
        target_monthly_expense_cents: row.get(24)?,
        version: row.get(25)?,
        device_id: row.get(26)?,
        created_at: row.get(27)?,
        updated_at: row.get(28)?,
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

fn write_pension_profile(conn: &Connection, input: &PensionProfileInput) -> Result<PensionProfile> {
    let bound_accounts_json = serde_json::to_string(&dedup_ids(&input.bound_account_ids))
        .map_err(|e| AppError::Db(format!("序列化绑定账户失败: {e}")))?;
    let bound_goals_json = serde_json::to_string(&dedup_ids(&input.bound_goal_ids))
        .map_err(|e| AppError::Db(format!("序列化绑定目标失败: {e}")))?;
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
            personal_savings_source, personal_savings_manual_balance_cents, \
            personal_savings_monthly_contribution_cents, personal_savings_pre_return_rate, \
            bound_account_ids, bound_goal_ids, monthly_contribution_override_cents, \
            pre_retirement_monthly_income_cents, target_monthly_expense_cents, \
            version, device_id, created_at, updated_at \
         ) VALUES ( \
            ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, \
            ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, 1, ?27, ?28, ?28 \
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
            personal_savings_source = excluded.personal_savings_source, \
            personal_savings_manual_balance_cents = excluded.personal_savings_manual_balance_cents, \
            personal_savings_monthly_contribution_cents = excluded.personal_savings_monthly_contribution_cents, \
            personal_savings_pre_return_rate = excluded.personal_savings_pre_return_rate, \
            bound_account_ids = excluded.bound_account_ids, \
            bound_goal_ids = excluded.bound_goal_ids, \
            monthly_contribution_override_cents = excluded.monthly_contribution_override_cents, \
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
            input.personal_savings_source.as_str(),
            input.personal_savings_manual_balance_cents,
            input.personal_savings_monthly_contribution_cents,
            input.personal_savings_pre_return_rate,
            bound_accounts_json,
            bound_goals_json,
            input.monthly_contribution_override_cents,
            input.pre_retirement_monthly_income_cents,
            input.target_monthly_expense_cents,
            dev,
            now,
        ],
    )?;
    get_pension_profile(conn)?.ok_or_else(|| AppError::Db("养老档案保存后读取失败".to_string()))
}

pub fn save_pension_profile(
    conn: &Connection,
    input: &PensionProfileInput,
) -> Result<PensionProfile> {
    validate_input(input)?;
    ensure_transaction(conn, || {
        validate_bound_accounts(conn, &input.bound_account_ids)?;
        let profile = write_pension_profile(conn, input)?;
        record_local(conn, PensionProfileCommand::from_input(input))?;
        Ok(profile)
    })
}

pub(crate) fn replay_upsert_pension_profile(
    conn: &Connection,
    input: &PensionProfileInput,
) -> Result<()> {
    validate_input(input)?;
    ensure_transaction(conn, || {
        write_pension_profile(conn, input)?;
        Ok(())
    })
}
