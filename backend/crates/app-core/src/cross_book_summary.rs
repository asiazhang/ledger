use rusqlite::Connection;
use serde::Serialize;

use ledger_infra::db::book_registry::{Book, is_demo_book};
use ledger_infra::db::data_location::DB_FILE_NAME;
use ledger_infra::db::encryption::DbFileKind;
use ledger_infra::db::encryption::probe_file_kind;
use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::db::{open_connection_readonly_in, schema_version};
use ledger_infra::error::Result;
use ledger_investment as investment;
use ledger_transaction::amount;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CrossBookBookStatus {
    Included,
    Locked,
    NotInitialized,
    SchemaMismatch,
    Unreadable,
}

#[derive(Debug, Clone, Serialize)]
pub struct CrossBookBookRow {
    pub id: String,
    pub name: String,
    pub status: CrossBookBookStatus,
}

#[derive(Debug, Serialize)]
pub struct CrossBookInvestmentSummary {
    pub target_currency: String,
    pub converted: bool,
    pub market_value_cents: i64,
    pub unrealized_pnl_cents: i64,
    pub cumulative_pnl_cents: i64,
    pub investable_assets_cents: i64,
    pub books: Vec<CrossBookBookRow>,
}

#[derive(Debug, Clone, Default)]
pub struct BookInvestmentReading {
    pub native_currency: String,
    pub holding_totals: Vec<investment::CurrencyHoldingTotals>,
    pub cumulative_pnl: Vec<investment::CurrencyCumulativePnl>,
    pub investable_assets: Option<(String, i64)>,
}

pub fn read_book_investment(conn: &Connection) -> Result<BookInvestmentReading> {
    ensure_transaction(conn, || {
        let holding_totals = investment::query_holdings_summary_by_currency(conn)?;
        let cumulative_pnl = investment::query_cumulative_pnl_summary(conn)?;
        let investable_assets_cents = investment::query_investable_assets_cents(conn)?;
        let native_currency = amount::default_currency_code(conn)?;
        Ok(BookInvestmentReading {
            native_currency: native_currency.clone(),
            holding_totals,
            cumulative_pnl,
            investable_assets: Some((native_currency, investable_assets_cents)),
        })
    })
}

pub fn read_active_book_and_merge(
    mut readings: Vec<BookInvestmentReading>,
    rows: Vec<CrossBookBookRow>,
    conn: &Connection,
) -> Result<CrossBookInvestmentSummary> {
    ensure_transaction(conn, || {
        readings.push(read_book_investment(conn)?);
        merge_book_readings(readings, rows, conn)
    })
}

pub fn merge_book_readings(
    readings: Vec<BookInvestmentReading>,
    rows: Vec<CrossBookBookRow>,
    conn: &Connection,
) -> Result<CrossBookInvestmentSummary> {
    ensure_transaction(conn, || {
        let target_currency = amount::default_currency_code(conn)?;
        let totals = merge_readings(&readings, &target_currency, &mut |cents, currency| {
            amount::convert_to_native_current(conn, cents, currency)
        })?;
        Ok(CrossBookInvestmentSummary {
            target_currency,
            converted: totals.converted,
            market_value_cents: totals.market_value_cents,
            unrealized_pnl_cents: totals.unrealized_pnl_cents,
            cumulative_pnl_cents: totals.cumulative_pnl_cents,
            investable_assets_cents: totals.investable_assets_cents,
            books: rows,
        })
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MergedTotals {
    pub market_value_cents: i64,
    pub unrealized_pnl_cents: i64,
    pub cumulative_pnl_cents: i64,
    pub investable_assets_cents: i64,
    pub converted: bool,
}

pub fn merge_readings(
    readings: &[BookInvestmentReading],
    target_currency: &str,
    convert: &mut dyn FnMut(i64, &str) -> Result<i64>,
) -> Result<MergedTotals> {
    let mut totals = MergedTotals {
        market_value_cents: 0,
        unrealized_pnl_cents: 0,
        cumulative_pnl_cents: 0,
        investable_assets_cents: 0,
        converted: readings
            .iter()
            .any(|r| r.native_currency != target_currency),
    };
    let mut add = |sum: &mut i64, cents: i64, currency: &str| -> Result<()> {
        if currency == target_currency {
            *sum += cents;
        } else {
            totals.converted = true;
            *sum += convert(cents, currency)?;
        }
        Ok(())
    };
    for reading in readings {
        for group in &reading.holding_totals {
            if let Some(cents) = group.market_value_cents {
                add(&mut totals.market_value_cents, cents, &group.currency_code)?;
            }
            if let Some(cents) = group.unrealized_pnl_cents {
                add(
                    &mut totals.unrealized_pnl_cents,
                    cents,
                    &group.currency_code,
                )?;
            }
        }
        for group in &reading.cumulative_pnl {
            add(
                &mut totals.cumulative_pnl_cents,
                group.cumulative_pnl_cents,
                &group.currency_code,
            )?;
        }
        if let Some((currency, cents)) = &reading.investable_assets {
            add(&mut totals.investable_assets_cents, *cents, currency)?;
        }
    }
    Ok(totals)
}

pub fn collect_other_books(
    books: &[Book],
    active_id: &str,
    active_schema_version: i64,
) -> (Vec<CrossBookBookRow>, Vec<BookInvestmentReading>) {
    let mut rows = Vec::with_capacity(books.len());
    let mut readings = Vec::new();
    for book in books {
        if is_demo_book(book) {
            continue;
        }
        if book.id == active_id {
            rows.push(CrossBookBookRow {
                id: book.id.clone(),
                name: book.name.clone(),
                status: CrossBookBookStatus::Included,
            });
            continue;
        }
        let (status, reading) = read_other_book(book, active_schema_version);
        rows.push(CrossBookBookRow {
            id: book.id.clone(),
            name: book.name.clone(),
            status,
        });
        if let Some(reading) = reading {
            readings.push(reading);
        }
    }
    (rows, readings)
}

fn read_other_book(
    book: &Book,
    active_schema_version: i64,
) -> (CrossBookBookStatus, Option<BookInvestmentReading>) {
    let db_path = book.dir.join(DB_FILE_NAME);
    let kind = match probe_file_kind(&db_path) {
        Ok(kind) => kind,
        Err(_) => return (CrossBookBookStatus::Unreadable, None),
    };
    match kind {
        DbFileKind::Empty => (CrossBookBookStatus::NotInitialized, None),
        DbFileKind::Encrypted => (CrossBookBookStatus::Locked, None),
        DbFileKind::Plaintext => {
            let conn = match open_connection_readonly_in(&book.dir) {
                Ok(conn) => conn,
                Err(_) => return (CrossBookBookStatus::Unreadable, None),
            };
            let version = match schema_version(&conn) {
                Ok(v) => v,
                Err(_) => return (CrossBookBookStatus::Unreadable, None),
            };
            if version != active_schema_version {
                return (CrossBookBookStatus::SchemaMismatch, None);
            }
            match read_book_investment(&conn) {
                Ok(reading) => (CrossBookBookStatus::Included, Some(reading)),
                Err(_) => (CrossBookBookStatus::Unreadable, None),
            }
        }
    }
}
