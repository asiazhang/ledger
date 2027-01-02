use ledger_transaction::{TransactionInput, create_transaction_internal};

use super::super::*;
use super::common::*;
use ledger_test_support::{
    seed_account, seed_exchange_rate, seed_fx_history_weeks, seed_instrument, seed_market_price,
};

fn make_buy_input_in(
    account_id: &str,
    instrument_id: &str,
    qty: f64,
    price: i64,
    fee: i64,
    currency: &str,
) -> TransactionInput {
    TransactionInput {
        currency_code: currency.into(),
        ..make_buy_input(account_id, instrument_id, qty, price, fee)
    }
}

fn totals_for(groups: &[CurrencyHoldingTotals], currency: &str) -> (Option<i64>, Option<i64>) {
    groups
        .iter()
        .find(|g| g.currency_code == currency)
        .map(|g| (g.market_value_cents, g.unrealized_pnl_cents))
        .unwrap_or((None, None))
}

#[test]
fn holdings_summary_groups_by_account_currency() {
    let conn = super::common::open();
    seed_account(&conn, "acc-cny", "境内账户", "investment", "CNY", 0);
    seed_instrument(&conn, "inst-cny", "510300", "沪深300ETF", "CNY", "sh");
    seed_exchange_rate(&conn, "CNY", "CNY", 1.0);
    create_transaction_internal(
        &conn,
        make_buy_input_in("acc-cny", "inst-cny", 10.0, 1_000_000, 0, "CNY"),
    )
    .unwrap();
    seed_market_price(&conn, "inst-cny", 1_200_000, "CNY");
    seed_account(&conn, "acc-usd", "美股账户", "investment", "USD", 0);
    seed_instrument(&conn, "inst-usd", "AAPL", "Apple", "USD", "nasdaq");
    seed_fx_history_weeks(&conn, "USD", "CNY", 7.0, &["2026-01-10"]);
    create_transaction_internal(
        &conn,
        make_buy_input_in("acc-usd", "inst-usd", 2.0, 500_000, 0, "USD"),
    )
    .unwrap();
    seed_market_price(&conn, "inst-usd", 600_000, "USD");
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();

    let groups = query_holdings_summary_by_currency(&conn).unwrap();
    assert_eq!(groups.len(), 2, "两币种各自成组");
    assert_eq!(totals_for(&groups, "CNY"), (Some(120_000), Some(20_000)));
    assert_eq!(totals_for(&groups, "USD"), (Some(12_000), Some(2_000)));
}

#[test]
fn holdings_summary_skips_null_values() {
    let conn = super::common::open();
    seed_account(&conn, "acc-a", "账户A", "investment", "CNY", 0);
    seed_instrument(&conn, "inst-priced", "PRICED", "有价标的", "CNY", "sh");
    seed_instrument(&conn, "inst-bare", "BARE", "缺价标的", "CNY", "sh");
    seed_exchange_rate(&conn, "CNY", "CNY", 1.0);
    create_transaction_internal(
        &conn,
        make_buy_input_in("acc-a", "inst-priced", 1.0, 1_000_000, 0, "CNY"),
    )
    .unwrap();
    create_transaction_internal(
        &conn,
        make_buy_input_in("acc-a", "inst-bare", 3.0, 1_000_000, 0, "CNY"),
    )
    .unwrap();
    seed_market_price(&conn, "inst-priced", 1_100_000, "CNY");

    let groups = query_holdings_summary_by_currency(&conn).unwrap();
    assert_eq!(
        totals_for(&groups, "CNY"),
        (Some(11_000), Some(1_000)),
        "缺价行不进两列合计（市值只含有价行 11_000 分；未实现 = 11_000 − 成本 10_000）"
    );

    seed_account(&conn, "acc-b", "账户B", "investment", "USD", 0);
    seed_instrument(&conn, "inst-bare2", "BARE2", "缺价标的2", "USD", "nasdaq");
    seed_fx_history_weeks(&conn, "USD", "CNY", 7.0, &["2026-01-10"]);
    create_transaction_internal(
        &conn,
        make_buy_input_in("acc-b", "inst-bare2", 1.0, 100_000, 0, "USD"),
    )
    .unwrap();
    let groups = query_holdings_summary_by_currency(&conn).unwrap();
    assert!(
        groups.iter().all(|g| g.currency_code != "USD"),
        "全空组不出现，实际 {groups:?}"
    );
}

#[test]
fn holdings_summary_includes_hidden_accounts() {
    let conn = super::common::open();
    seed_account(&conn, "acc-h", "隐藏投资账户", "investment", "CNY", 0);
    seed_instrument(&conn, "inst-h", "HID", "隐藏标的", "CNY", "sh");
    seed_exchange_rate(&conn, "CNY", "CNY", 1.0);
    create_transaction_internal(
        &conn,
        make_buy_input_in("acc-h", "inst-h", 5.0, 1_000_000, 0, "CNY"),
    )
    .unwrap();
    seed_market_price(&conn, "inst-h", 1_000_000, "CNY");
    conn.execute("UPDATE accounts SET is_hidden=1 WHERE id='acc-h'", [])
        .unwrap();

    let groups = query_holdings_summary_by_currency(&conn).unwrap();
    assert_eq!(
        totals_for(&groups, "CNY"),
        (Some(50_000), Some(0)),
        "隐藏账户持仓照常计入（Holding 口径）"
    );
}

#[test]
fn investable_assets_equals_investment_cash_plus_market_value() {
    let conn = super::common::open();
    seed_account(&conn, "acc-inv", "投资账户", "investment", "CNY", 200_000);
    seed_account(&conn, "acc-life", "生活现金", "cash", "CNY", 999_999);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    seed_instrument(&conn, "inst-ia", "IA", "标的", "CNY", "sh");
    seed_exchange_rate(&conn, "CNY", "CNY", 1.0);
    create_transaction_internal(
        &conn,
        make_buy_input_in("acc-inv", "inst-ia", 10.0, 1_000_000, 0, "CNY"),
    )
    .unwrap();
    seed_market_price(&conn, "inst-ia", 1_200_000, "CNY");

    let total = query_investable_assets_cents(&conn).unwrap();
    assert_eq!(
        total,
        (200_000 - 100_000) + 120_000,
        "现金（买入后净额） + 市值；生活现金不计入"
    );
}

#[test]
fn investable_assets_excludes_hidden_accounts() {
    let conn = super::common::open();
    seed_account(&conn, "acc-h", "隐藏投资账户", "investment", "CNY", 70_000);
    seed_instrument(&conn, "inst-h", "HID", "隐藏标的", "CNY", "sh");
    seed_exchange_rate(&conn, "CNY", "CNY", 1.0);
    create_transaction_internal(
        &conn,
        make_buy_input_in("acc-h", "inst-h", 5.0, 1_000_000, 0, "CNY"),
    )
    .unwrap();
    seed_market_price(&conn, "inst-h", 1_000_000, "CNY");
    conn.execute("UPDATE accounts SET is_hidden=1 WHERE id='acc-h'", [])
        .unwrap();

    let total = query_investable_assets_cents(&conn).unwrap();
    assert_eq!(total, 0, "隐藏投资账户的现金与持仓一并不进分子");
}

#[test]
fn investable_assets_binds_financial_freedom_numerator() {
    let conn = super::common::open();
    seed_account(&conn, "acc-inv", "投资账户", "investment", "CNY", 30_000);
    seed_instrument(&conn, "inst-b", "BIND", "绑定标的", "CNY", "sh");
    seed_exchange_rate(&conn, "CNY", "CNY", 1.0);
    create_transaction_internal(
        &conn,
        make_buy_input_in("acc-inv", "inst-b", 2.0, 1_000_000, 0, "CNY"),
    )
    .unwrap();
    seed_market_price(&conn, "inst-b", 1_500_000, "CNY");

    let extracted = query_investable_assets_cents(&conn).unwrap();
    let overview = query_financial_freedom(&conn).unwrap();
    assert_eq!(
        extracted, overview.numerator_cents,
        "分子提取与自由度总览必须同源等值"
    );
}

#[test]
fn investable_assets_missing_rate_raises_coded_error() {
    let conn = super::common::open();
    seed_account(&conn, "acc-usd", "美股账户", "investment", "USD", 80_000);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();

    let err = query_investable_assets_cents(&conn).unwrap_err();
    assert!(
        err.is_code("fx.rate-missing"),
        "缺汇率应报 fx.rate-missing，实际 {err:?}"
    );
}

#[test]
fn financial_freedom_denominator_uses_branch_effective_budget() {
    let conn = super::common::open();
    let now = ledger_infra::db::now_iso();
    let device_id = ledger_sync_protocol::device::device_id(&conn).unwrap();
    conn.execute(
        "INSERT INTO categories (id,name,kind,parent_id,icon,sort_order,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('ff-p','餐饮','expense',NULL,NULL,0,?1,?1,1,?2,0), \
                ('ff-c','外卖','expense','ff-p',NULL,0,?1,?1,1,?2,0), \
                ('ff-up','无预算父','expense',NULL,NULL,0,?1,?1,1,?2,0), \
                ('ff-uc','有预算子','expense','ff-up',NULL,0,?1,?1,1,?2,0)",
        rusqlite::params![now, device_id],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO budgets (id,category_id,period,amount_cents,start_date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('ff-bp','ff-p','monthly',3000,'2026-07-01',?1,?1,1,?2,0), \
                ('ff-bc','ff-c','monthly',1000,'2026-07-01',?1,?1,1,?2,0), \
                ('ff-buc','ff-uc','monthly',500,'2026-07-01',?1,?1,1,?2,0)",
        rusqlite::params![now, device_id],
    )
    .unwrap();

    let overview = query_financial_freedom(&conn).unwrap();
    assert_eq!(overview.denominator_cents, 36_000 + 6_000);
}
