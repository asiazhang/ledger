use rusqlite::Connection;

use ledger_test_support as test_support;
use ledger_transaction::amount::TransactionKind;
use ledger_transaction::write::funding::validate_funding_account;

fn setup(conn: &Connection) {
    test_support::seed_account(conn, "acc-cash", "现金", "cash", "CNY", 0);
    test_support::seed_account(conn, "acc-bank", "银行", "bank", "CNY", 0);
    test_support::seed_account(conn, "acc-inv", "证券", "investment", "CNY", 0);
    test_support::seed_account(conn, "acc-debt", "负债", "debt", "CNY", 0);
    test_support::seed_account(conn, "acc-usd", "美元现金", "bank", "USD", 0);
}

#[test]
fn none_funding_always_passes() {
    let conn = crate::tests::common::open_wired();
    setup(&conn);
    for kind in [
        TransactionKind::Income,
        TransactionKind::Expense,
        TransactionKind::Transfer,
        TransactionKind::Refund,
        TransactionKind::Buy,
        TransactionKind::Sell,
    ] {
        assert!(validate_funding_account(&conn, kind, None, "CNY").is_ok());
    }
}

#[test]
fn non_buy_sell_kinds_carrying_funding_rejected() {
    let conn = crate::tests::common::open_wired();
    setup(&conn);
    for kind in [
        TransactionKind::Income,
        TransactionKind::Expense,
        TransactionKind::Transfer,
        TransactionKind::Refund,
        TransactionKind::Dividend,
        TransactionKind::Split,
    ] {
        let err = validate_funding_account(&conn, kind, Some("acc-cash"), "CNY").unwrap_err();
        assert_eq!(err.code().unwrap(), "transaction.funding-unsupported");
        assert!(err.to_string().contains("不能携带出资账户"), "实际: {err}");
    }
}

#[test]
fn buy_sell_with_cash_like_funding_passes() {
    let conn = crate::tests::common::open_wired();
    setup(&conn);
    test_support::seed_account(&conn, "acc-credit", "信用卡", "credit", "CNY", 0);
    test_support::seed_account(&conn, "acc-ewallet", "钱包", "ewallet", "CNY", 0);
    test_support::seed_account(&conn, "acc-other", "其他", "other", "CNY", 0);
    for funding in [
        "acc-cash",
        "acc-bank",
        "acc-credit",
        "acc-ewallet",
        "acc-other",
    ] {
        for kind in [TransactionKind::Buy, TransactionKind::Sell] {
            assert!(
                validate_funding_account(&conn, kind, Some(funding), "CNY").is_ok(),
                "{kind} 携带现金类出资账户 {funding} 应放行"
            );
        }
    }
}

#[test]
fn investment_and_receivable_debt_funding_rejected() {
    let conn = &crate::tests::common::open_wired();
    setup(conn);
    test_support::seed_account(conn, "acc-receivable", "应收", "receivable", "CNY", 0);
    for funding in ["acc-inv", "acc-debt", "acc-receivable"] {
        let err =
            validate_funding_account(conn, TransactionKind::Buy, Some(funding), "CNY").unwrap_err();
        assert_eq!(err.code().unwrap(), "funding.account-type-unsupported");
    }
}

#[test]
fn missing_or_deleted_funding_account_not_found() {
    let conn = &crate::tests::common::open_wired();
    setup(conn);
    let err =
        validate_funding_account(conn, TransactionKind::Buy, Some("acc-nope"), "CNY").unwrap_err();
    assert_eq!(err.code().unwrap(), "funding.account-not-found");
    conn.execute("UPDATE accounts SET is_deleted=1 WHERE id='acc-cash'", [])
        .unwrap();
    let err =
        validate_funding_account(conn, TransactionKind::Buy, Some("acc-cash"), "CNY").unwrap_err();
    assert_eq!(err.code().unwrap(), "funding.account-not-found");
}

#[test]
fn funding_currency_must_match_transaction_currency() {
    let conn = &crate::tests::common::open_wired();
    setup(conn);
    let err =
        validate_funding_account(conn, TransactionKind::Buy, Some("acc-usd"), "CNY").unwrap_err();
    assert_eq!(err.code().unwrap(), "funding.currency-mismatch");
    assert!(validate_funding_account(conn, TransactionKind::Buy, Some("acc-usd"), "USD").is_ok());
}
