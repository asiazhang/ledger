use chrono::NaiveDate;
use rusqlite::{Connection, OptionalExtension, params};

use ledger_accounts::AccountType;
use ledger_infra::db::query::{query_all, query_one};
use ledger_infra::error::{AppError, Result};

use crate::model::{Loan, LoanOccurrence};

pub(super) const LOAN_COLUMNS: &str = "id,name,debt_account_id,default_payment_account_id,interest_category_id,\
     repayment_method,initial_principal_cents,annual_rate_bps,total_periods,\
     repayment_day,first_repayment_date,status,created_at,updated_at,version,\
     device_id,is_deleted";

pub(crate) const OCCURRENCE_COLUMNS: &str = "id,loan_id,period_number,due_date,planned_payment_cents,planned_principal_cents,\
     planned_interest_cents,actual_payment_cents,actual_interest_cents,status,payment_tx_id,interest_tx_id,idempotency_key,\
     created_at,updated_at,version,device_id,is_deleted";

const FUND_ACCOUNT_TYPES: [AccountType; 5] = [
    AccountType::Cash,
    AccountType::Bank,
    AccountType::Credit,
    AccountType::Ewallet,
    AccountType::Other,
];

pub(super) struct AccountRow {
    pub(super) kind: AccountType,
    pub(super) currency_code: String,
    pub(super) is_hidden: bool,
    pub(super) is_deleted: bool,
}

pub(super) fn read_account_row(conn: &Connection, account_id: &str) -> Result<Option<AccountRow>> {
    conn.query_row(
        "SELECT type,currency_code,is_hidden,is_deleted FROM accounts WHERE id=?1",
        params![account_id],
        |r| {
            Ok(AccountRow {
                kind: r.get(0)?,
                currency_code: r.get(1)?,
                is_hidden: r.get::<_, i64>(2)? != 0,
                is_deleted: r.get::<_, i64>(3)? != 0,
            })
        },
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn parse_date(raw: &str) -> Result<NaiveDate> {
    NaiveDate::parse_from_str(raw, "%Y-%m-%d").map_err(|_| {
        AppError::codedp(
            "loan.date-invalid",
            format!("日期格式无效，应为 YYYY-MM-DD: {raw}"),
            &[raw],
        )
    })
}

pub(super) fn validate_expense_category(
    conn: &Connection,
    category_id: &str,
    code: &'static str,
    label: &str,
) -> Result<()> {
    let kind: Option<String> = conn
        .query_row(
            "SELECT kind FROM categories WHERE id=?1 AND is_deleted=0",
            params![category_id],
            |r| r.get(0),
        )
        .optional()?;
    if kind.as_deref() != Some("expense") {
        return Err(AppError::codedp(
            code,
            format!("{label}分类不存在、已删除或非支出分类: {category_id}"),
            &[category_id],
        ));
    }
    Ok(())
}

pub(super) fn validate_interest_category(conn: &Connection, category_id: &str) -> Result<()> {
    validate_expense_category(conn, category_id, "loan.interest-category-invalid", "利息")
}

pub(super) enum AccountRole {
    Payment,
    Disbursement,
}

pub(super) fn validate_account(
    conn: &Connection,
    account_id: &str,
    debt_account_id: &str,
    currency_code: &str,
    role: AccountRole,
) -> Result<()> {
    let (code_prefix, label, black_hole_message, require_fund_type) = match role {
        AccountRole::Payment => (
            "loan.payment-account",
            "默认扣款账户",
            "黑洞账户不能作为默认扣款账户",
            true,
        ),
        AccountRole::Disbursement => (
            "loan.disbursement-account",
            "放款目标账户",
            "放款目标账户不能是隐藏账户",
            false,
        ),
    };
    let not_active = |message: String| {
        AppError::codedp(&format!("{code_prefix}-not-active"), message, &[account_id])
    };
    let row = read_account_row(conn, account_id)?
        .ok_or_else(|| not_active(format!("{label}不存在或已删除: {account_id}")))?;
    if row.is_deleted {
        return Err(not_active(format!("{label}不存在或已删除: {account_id}")));
    }
    if account_id == debt_account_id {
        return Err(AppError::codedp(
            &format!("{code_prefix}-is-debt-account"),
            format!("{label}不能是贷款债务账户本身: {account_id}"),
            &[account_id],
        ));
    }
    if row.is_hidden {
        return Err(AppError::codedp(
            &format!("{code_prefix}-black-hole"),
            format!("{black_hole_message}: {account_id}"),
            &[account_id],
        ));
    }
    if require_fund_type && !FUND_ACCOUNT_TYPES.contains(&row.kind) {
        return Err(AppError::codedp(
            &format!("{code_prefix}-not-fund-account"),
            format!("{label}不是资金账户: {account_id}"),
            &[account_id],
        ));
    }
    if row.currency_code != currency_code {
        return Err(AppError::codedp(
            &format!("{code_prefix}-currency-mismatch"),
            format!(
                "{label}币种（{}）与贷款币种（{currency_code}）不一致: {account_id}",
                row.currency_code
            ),
            &[row.currency_code.as_str(), currency_code, account_id],
        ));
    }
    Ok(())
}

pub(crate) fn require_loan_row(
    conn: &Connection,
    loan_id: &str,
    include_deleted: bool,
) -> Result<Loan> {
    let sql = if include_deleted {
        format!("SELECT {LOAN_COLUMNS} FROM loans WHERE id=?1")
    } else {
        format!("SELECT {LOAN_COLUMNS} FROM loans WHERE id=?1 AND is_deleted=0")
    };
    query_one::<Loan, _>(conn, &sql, [loan_id])?.ok_or_else(|| {
        AppError::codedp_not_found(
            "loan.not-found",
            format!("贷款不存在: {loan_id}"),
            &[loan_id],
        )
    })
}

pub(super) fn require_active_loan(conn: &Connection, loan_id: &str) -> Result<Loan> {
    let loan = require_loan_row(conn, loan_id, false)?;
    if loan.status.as_str() != "active" {
        return Err(AppError::codedp(
            "loan.not-active",
            format!("贷款已结清，不可执行该操作: {loan_id}"),
            &[loan_id],
        ));
    }
    Ok(loan)
}

pub(crate) fn require_occurrence(conn: &Connection, occurrence_id: &str) -> Result<LoanOccurrence> {
    let sql =
        format!("SELECT {OCCURRENCE_COLUMNS} FROM loan_occurrences WHERE id=?1 AND is_deleted=0");
    query_one::<LoanOccurrence, _>(conn, &sql, [occurrence_id])?.ok_or_else(|| {
        AppError::codedp_not_found(
            "loan.occurrence-not-found",
            format!("贷款期次不存在: {occurrence_id}"),
            &[occurrence_id],
        )
    })
}

pub(crate) fn all_occurrences(conn: &Connection, loan_id: &str) -> Result<Vec<LoanOccurrence>> {
    let sql = format!(
        "SELECT {OCCURRENCE_COLUMNS} FROM loan_occurrences \
         WHERE loan_id=?1 AND is_deleted=0 ORDER BY period_number"
    );
    query_all(conn, &sql, [loan_id])
}

pub(crate) fn debt_currency(conn: &Connection, loan: &Loan) -> Result<String> {
    let row = read_account_row(conn, &loan.debt_account_id)?.ok_or_else(|| {
        AppError::codedp(
            "loan.debt-account-not-active",
            format!("贷款债务账户不存在: {}", loan.debt_account_id),
            &[loan.debt_account_id.as_str()],
        )
    })?;
    Ok(row.currency_code)
}

pub(crate) fn remaining_from_debt_balance(conn: &Connection, debt_account_id: &str) -> Result<i64> {
    let balance = ledger_accounts::balance::cached_balance(conn, debt_account_id)?;
    Ok(-balance)
}
