use chrono::{Datelike, NaiveDate};
use ledger_infra::db::now_iso;
use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::{AppError, Result};
use ledger_sync_protocol::device::device_id;
use ledger_transaction::amount::{
    convert_to_currency_current, default_currency_code, expense_net_expr, income_net_expr,
};
use rusqlite::{Connection, OptionalExtension};

use super::command::{PensionProfileCommand, record_local};
use super::estimate::validate_input;
use super::model::{
    ParticipantCategory, PensionProfile, PensionProfileInput, PensionProfileSnapshot,
    PersonalSavingsSource,
};
use super::rules::{format_year_month, year_month_index};
use super::source::{dedup_ids, validate_bound_accounts};

pub(crate) const SINGLETON_ID: &str = "default";

const SELECT_SQL: &str = "\
    SELECT birth_year_month, category, contributed_months, \
           personal_account_balance_cents, current_contribution_base_cents, \
           local_avg_wage_cents, employment_end_year_month, flexible_contribution_index, \
           retirement_age_override, wage_growth_rate, base_growth_rate, account_interest_rate, \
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
    let personal_savings_enabled: i64 = row.get(16)?;
    let raw_source: String = row.get(17)?;
    let personal_savings_source = PersonalSavingsSource::parse(&raw_source).ok_or_else(|| {
        rusqlite::Error::FromSqlConversionFailure(
            17,
            rusqlite::types::Type::Text,
            Box::new(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                format!("unknown personal savings source: {raw_source}"),
            )),
        )
    })?;
    let raw_bound_accounts: String = row.get(21)?;
    let raw_bound_goals: String = row.get(22)?;
    Ok(PensionProfile {
        birth_year_month: row.get(0)?,
        category,
        contributed_months: row.get(2)?,
        personal_account_balance_cents: row.get(3)?,
        current_contribution_base_cents: row.get(4)?,
        local_avg_wage_cents: row.get(5)?,
        employment_end_year_month: row.get(6)?,
        flexible_contribution_index: row.get(7)?,
        retirement_age_override: row.get(8)?,
        wage_growth_rate: row.get(9)?,
        base_growth_rate: row.get(10)?,
        account_interest_rate: row.get(11)?,
        historical_avg_index: row.get(12)?,
        inflation_rate: row.get(13)?,
        life_expectancy_age: row.get(14)?,
        post_retirement_return_rate: row.get(15)?,
        personal_savings_enabled: personal_savings_enabled != 0,
        personal_savings_source,
        personal_savings_manual_balance_cents: row.get(18)?,
        personal_savings_monthly_contribution_cents: row.get(19)?,
        personal_savings_pre_return_rate: row.get(20)?,
        bound_account_ids: parse_id_list(&raw_bound_accounts, 21)?,
        bound_goal_ids: parse_id_list(&raw_bound_goals, 22)?,
        monthly_contribution_override_cents: row.get(23)?,
        pre_retirement_monthly_income_cents: row.get(24)?,
        target_monthly_expense_cents: row.get(25)?,
        version: row.get(26)?,
        device_id: row.get(27)?,
        created_at: row.get(28)?,
        updated_at: row.get(29)?,
    })
}

pub fn get_pension_profile(conn: &Connection) -> Result<Option<PensionProfile>> {
    conn.query_row(SELECT_SQL, rusqlite::params![SINGLETON_ID], row_to_profile)
        .optional()
        .map_err(AppError::from)
}

fn trailing_monthly_average(
    conn: &Connection,
    expr: &str,
    start_ym: &str,
    end_ym: &str,
) -> Result<i64> {
    let sql = format!(
        "SELECT substr(t.date, 1, 7) AS ym, SUM({expr}) AS total \
         FROM transactions t \
         WHERE t.is_deleted = 0 AND substr(t.date, 1, 7) >= ?1 AND substr(t.date, 1, 7) <= ?2 \
         GROUP BY ym \
         HAVING total > 0"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(rusqlite::params![start_ym, end_ym], |r| r.get::<_, i64>(1))?;
    let mut sum: i64 = 0;
    let mut count: i64 = 0;
    for row in rows {
        sum = sum.saturating_add(row?);
        count += 1;
    }
    if count == 0 {
        return Ok(0);
    }
    Ok((sum as f64 / count as f64).round() as i64)
}

fn native_to_cny_or_zero(conn: &Connection, cents: i64, native_currency: &str) -> i64 {
    if cents <= 0 {
        return 0;
    }
    if native_currency == "CNY" {
        return cents;
    }
    convert_to_currency_current(conn, cents, native_currency, "CNY")
        .ok()
        .unwrap_or(0)
}

pub fn get_pension_profile_snapshot_as_of(
    conn: &Connection,
    today: NaiveDate,
) -> Result<PensionProfileSnapshot> {
    ensure_transaction(conn, || {
        let profile = get_pension_profile(conn)?;
        let native_currency = default_currency_code(conn)?;
        let annual_total_cents = ledger_budget::annual_budget_total_cents(conn)?;
        let raw_budget_monthly = (annual_total_cents as f64 / 12.0).round() as i64;
        let end_idx = year_month_index(today.year(), today.month() as i32);
        let start_ym = format_year_month(end_idx - 11);
        let end_ym = format_year_month(end_idx);
        let income_expr = income_net_expr("t");
        let expense_expr = expense_net_expr("t");
        let raw_income_monthly = trailing_monthly_average(conn, &income_expr, &start_ym, &end_ym)?;
        let raw_expense_monthly =
            trailing_monthly_average(conn, &expense_expr, &start_ym, &end_ym)?;
        Ok(PensionProfileSnapshot {
            profile,
            annual_budget_monthly_reference_cents: native_to_cny_or_zero(
                conn,
                raw_budget_monthly,
                &native_currency,
            ),
            recent_monthly_income_reference_cents: native_to_cny_or_zero(
                conn,
                raw_income_monthly,
                &native_currency,
            ),
            recent_monthly_expense_reference_cents: native_to_cny_or_zero(
                conn,
                raw_expense_monthly,
                &native_currency,
            ),
        })
    })
}

pub fn get_pension_profile_snapshot(conn: &Connection) -> Result<PensionProfileSnapshot> {
    get_pension_profile_snapshot_as_of(conn, chrono::Local::now().date_naive())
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
            id, birth_year_month, category, contributed_months, \
            personal_account_balance_cents, current_contribution_base_cents, \
            local_avg_wage_cents, employment_end_year_month, flexible_contribution_index, \
            retirement_age_override, wage_growth_rate, base_growth_rate, account_interest_rate, \
            historical_avg_index, inflation_rate, \
            life_expectancy_age, post_retirement_return_rate, personal_savings_enabled, \
            personal_savings_source, personal_savings_manual_balance_cents, \
            personal_savings_monthly_contribution_cents, personal_savings_pre_return_rate, \
            bound_account_ids, bound_goal_ids, monthly_contribution_override_cents, \
            pre_retirement_monthly_income_cents, target_monthly_expense_cents, \
            version, device_id, created_at, updated_at \
         ) VALUES ( \
            ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, \
            ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, 1, ?28, ?29, ?29 \
         ) \
         ON CONFLICT(id) DO UPDATE SET \
            birth_year_month = excluded.birth_year_month, \
            category = excluded.category, \
            contributed_months = excluded.contributed_months, \
            personal_account_balance_cents = excluded.personal_account_balance_cents, \
            current_contribution_base_cents = excluded.current_contribution_base_cents, \
            local_avg_wage_cents = excluded.local_avg_wage_cents, \
            employment_end_year_month = excluded.employment_end_year_month, \
            flexible_contribution_index = excluded.flexible_contribution_index, \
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
            input.contributed_months,
            input.personal_account_balance_cents,
            input.current_contribution_base_cents,
            input.local_avg_wage_cents,
            input.employment_end_year_month,
            input.flexible_contribution_index,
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
