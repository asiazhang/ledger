use rusqlite::{Connection, OptionalExtension, params};

use ledger_infra::db::{deterministic_uuid, now_iso};
use ledger_infra::error::{AppError, Result};
use ledger_sync_protocol::device::device_id;
use ledger_transaction::NormalizedTransaction;
use ledger_transaction::amount::TransactionKind;
use ledger_transaction::seams::balance::{RowAccounts, refresh_affected_balances};
use ledger_transaction::write::writer;

use crate::command::{LegCommandRow, LegDeleteRow};

pub(crate) fn transaction_exists(conn: &Connection, tx_id: &str) -> Result<bool> {
    let hit: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM transactions WHERE id=?1",
            params![tx_id],
            |r| r.get(0),
        )
        .optional()?;
    Ok(hit.is_some())
}

pub(crate) fn fresh_leg_id(
    conn: &Connection,
    seed: &str,
    error_code: &'static str,
    exhausted_msg: &'static str,
) -> Result<String> {
    let base = deterministic_uuid(seed);
    if !transaction_exists(conn, &base)? {
        return Ok(base);
    }
    for n in 0..1024 {
        let candidate = deterministic_uuid(&format!("{seed}|retry|{n}"));
        if !transaction_exists(conn, &candidate)? {
            return Ok(candidate);
        }
    }
    Err(AppError::coded(error_code, exhausted_msg))
}

pub(crate) struct LegState {
    pub amount_cents: i64,
    pub account_id: Option<String>,
    pub to_account_id: Option<String>,
    pub funding_account_id: Option<String>,
    pub is_deleted: bool,
}

pub(crate) fn read_leg_state(conn: &Connection, tx_id: &str) -> Result<Option<LegState>> {
    conn.query_row(
        "SELECT amount_cents,account_id,to_account_id,funding_account_id,is_deleted \
         FROM transactions WHERE id=?1",
        params![tx_id],
        |r| {
            Ok(LegState {
                amount_cents: r.get(0)?,
                account_id: r.get(1)?,
                to_account_id: r.get(2)?,
                funding_account_id: r.get(3)?,
                is_deleted: r.get::<_, i64>(4)? != 0,
            })
        },
    )
    .optional()
    .map_err(Into::into)
}

pub(crate) struct LegSpec<'a> {
    pub tx_id: &'a str,
    pub kind: TransactionKind,
    pub amount_cents: i64,
    pub currency_code: &'a str,
    pub account_id: &'a str,
    pub to_account_id: Option<&'a str>,
    pub category_id: Option<&'a str>,
    pub loan_id: &'a str,
    pub date: &'a str,
}

pub(crate) fn insert_leg(conn: &Connection, spec: &LegSpec) -> Result<writer::NormalizedRow> {
    let norm = writer::normalize(
        conn,
        &writer::Input {
            kind: spec.kind,
            amount_cents: spec.amount_cents,
            currency_code: spec.currency_code.to_string(),
            account_id: Some(spec.account_id.to_string()),
            to_account_id: spec.to_account_id.map(str::to_string),
            funding_account_id: None,
            category_id: spec.category_id.map(str::to_string),
            funding: Vec::new(),
            existing_funding: Vec::new(),
            purchases: Vec::new(),
            existing_purchases: Vec::new(),
            merchant_id: None,
            existing_merchant_id: None,
            policy_id: None,
            existing_policy_id: None,
            loan_id: Some(spec.loan_id.to_string()),
            existing_loan_id: None,
            refund_of_transaction_id: None,
            note: None,
            source_order_no: None,
            date: spec.date.to_string(),
            fx_rate: None,
            fx_edit_baseline: None,
        },
    )?;
    writer::insert_row_with_id(conn, spec.tx_id, &norm)?;
    Ok(norm)
}

pub(crate) fn leg_command_row(id: &str, norm: &writer::NormalizedRow) -> LegCommandRow {
    LegCommandRow {
        id: id.to_string(),
        row: NormalizedTransaction::from(norm),
    }
}

pub(crate) fn read_leg_command_row(conn: &Connection, tx_id: &str) -> Result<LegCommandRow> {
    let row: NormalizedTransaction = conn.query_row(
        "SELECT kind,amount_cents,currency_code,amount_native_cents,fx_rate_used,account_id,to_account_id,funding_account_id,category_id,merchant_id,policy_id,loan_id,refund_of_transaction_id,note,source_order_no,date,fx_rate_source FROM transactions WHERE id=?1",
        params![tx_id],
        |r| {
            Ok(NormalizedTransaction {
                kind: r.get(0)?,
                amount_cents: r.get(1)?,
                currency_code: r.get(2)?,
                amount_native_cents: r.get(3)?,
                fx_rate_used: r.get(4)?,
                fx_rate_source: r.get(16)?,
                account_id: r.get(5)?,
                to_account_id: r.get(6)?,
                funding_account_id: r.get(7)?,
                funding: Vec::new(),
                purchases: Vec::new(),
                category_id: r.get(8)?,
                merchant_id: r.get(9)?,
                policy_id: r.get(10)?,
                loan_id: r.get(11)?,
                refund_of_transaction_id: r.get(12)?,
                note: r.get(13)?,
                source_order_no: r.get(14)?,
                date: r.get(15)?,
            })
        },
    )?;
    Ok(LegCommandRow {
        id: tx_id.to_string(),
        row,
    })
}

pub(crate) fn leg_delete_rows(
    conn: &Connection,
    tx_ids: &[Option<String>],
) -> Result<Vec<LegDeleteRow>> {
    let mut rows = Vec::new();
    for tx_id in tx_ids.iter().flatten() {
        let triples: Option<(Option<String>, Option<String>, Option<String>)> = conn
            .query_row(
                "SELECT account_id,to_account_id,funding_account_id FROM transactions WHERE id=?1",
                params![tx_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        let (account_id, to_account_id, funding_account_id) = triples.unwrap_or((None, None, None));
        rows.push(LegDeleteRow {
            tx_id: tx_id.clone(),
            account_id,
            to_account_id,
            funding_account_id,
        });
    }
    Ok(rows)
}

fn refresh_leg_accounts(conn: &Connection, state: &LegState, resurrecting: bool) -> Result<()> {
    let accounts = RowAccounts {
        account_id: state.account_id.as_deref(),
        to_account_id: state.to_account_id.as_deref(),
        funding_account_id: state.funding_account_id.as_deref(),
        funding_items: &[],
    };
    if resurrecting {
        refresh_affected_balances(conn, None, Some(accounts))
    } else {
        refresh_affected_balances(conn, Some(accounts), None)
    }
}

pub(crate) fn soft_delete_leg(conn: &Connection, tx_id: &str) -> Result<()> {
    let Some(state) = read_leg_state(conn, tx_id)? else {
        return Ok(());
    };
    if state.is_deleted {
        return Ok(());
    }
    conn.execute(
        "UPDATE transactions SET is_deleted=1, updated_at=?2, version=version+1, device_id=?3 WHERE id=?1",
        params![tx_id, now_iso(), device_id(conn)?],
    )?;
    refresh_leg_accounts(conn, &state, false)
}

pub(crate) fn resurrect_leg(conn: &Connection, tx_id: &str) -> Result<bool> {
    let Some(state) = read_leg_state(conn, tx_id)? else {
        return Ok(false);
    };
    if !state.is_deleted {
        return Ok(false);
    }
    conn.execute(
        "UPDATE transactions SET is_deleted=0, updated_at=?2, version=version+1, device_id=?3 \
         WHERE id=?1",
        params![tx_id, now_iso(), device_id(conn)?],
    )?;
    refresh_leg_accounts(conn, &state, true)?;
    Ok(true)
}

pub(crate) fn replay_insert_leg(conn: &Connection, leg: &LegCommandRow) -> Result<bool> {
    if transaction_exists(conn, &leg.id)? {
        return Ok(false);
    }
    writer::validate_accounts_alive(
        conn,
        leg.row.account_id.as_deref(),
        leg.row.to_account_id.as_deref(),
        leg.row.funding_account_id.as_deref(),
        &[],
    )?;
    writer::validate_currency_consistency(
        conn,
        leg.row.account_id.as_deref(),
        leg.row.to_account_id.as_deref(),
        &leg.row.currency_code,
    )?;
    if leg.row.kind == TransactionKind::Expense
        && let Some(category_id) = &leg.row.category_id
    {
        let alive: bool = conn
            .query_row(
                "SELECT 1 FROM categories WHERE id=?1 AND is_deleted=0",
                params![category_id],
                |_| Ok(true),
            )
            .optional()?
            .is_some();
        if !alive {
            return Err(AppError::codedp_not_found(
                "category.not-found",
                format!("分类不存在或已删除: {category_id}"),
                &[category_id.as_str()],
            ));
        }
    }
    let norm = writer::NormalizedRow::try_from(&leg.row)?;
    writer::insert_row_with_id(conn, &leg.id, &norm)?;
    Ok(true)
}

pub(crate) fn replay_soft_delete_legs(conn: &Connection, legs: &[LegDeleteRow]) -> Result<()> {
    for leg in legs {
        soft_delete_leg(conn, &leg.tx_id)?;
    }
    Ok(())
}

pub(crate) fn replay_repair_leg(
    conn: &Connection,
    leg_tx_id: &str,
    resurrected: bool,
    leg_row: &LegCommandRow,
) -> Result<()> {
    match read_leg_state(conn, leg_tx_id)? {
        Some(state) if state.is_deleted && resurrected => {
            resurrect_leg(conn, leg_tx_id)?;
        }
        Some(_) => {}
        None => {
            replay_insert_leg(conn, leg_row)?;
        }
    }
    Ok(())
}
