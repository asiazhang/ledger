use crate::tests::common::make_input;
use rusqlite::Connection;
use rusqlite::params;
use tauri_app_lib::ledger_transaction::amount::TransactionKind;
use tauri_app_lib::ledger_transaction::{
    NormalizedTransaction, create_transaction_internal, delete_transaction_internal,
    get_transaction_internal, update_transaction_internal,
};
use tauri_app_lib::test_support;

fn seed_loan(conn: &Connection, id: &str, debt_account: &str, category: &str) {
    conn.execute(
        "INSERT INTO loans \
         (id,name,debt_account_id,default_payment_account_id,interest_category_id,\
         repayment_method,initial_principal_cents,annual_rate_bps,total_periods,\
         repayment_day,first_repayment_date,status,is_deleted,version,device_id,\
         created_at,updated_at) \
         VALUES (?1,'住房贷款',?2,?3,?4,'equal_payment',1200000,1200,12,31,\
         '2025-01-31','active',0,1,'test-device',?5,?5)",
        params![
            id,
            debt_account,
            debt_account,
            category,
            test_support::FIXED_NOW
        ],
    )
    .unwrap();
}

fn setup() -> (Connection, String, String) {
    let conn = test_support::open();
    test_support::seed_account(&conn, "acc-loan-from", "工资卡", "bank", "CNY", 0);
    test_support::seed_account(&conn, "acc-loan-debt", "贷款债务", "debt", "CNY", 0);
    let category_id = crate::tests::common::seed_category(&conn, "利息", "expense");
    seed_loan(&conn, "loan-1", "acc-loan-debt", &category_id);
    (conn, "loan-1".to_string(), category_id)
}

fn loan_transfer_input(amount: i64) -> tauri_app_lib::ledger_transaction::TransactionInput {
    let mut input = make_input(
        "acc-loan-from",
        TransactionKind::Transfer,
        amount,
        "2026-01-01",
    );
    input.to_account_id = Some("acc-loan-debt".into());
    input.loan_id = Some("loan-1".into());
    input
}

#[test]
fn create_with_loan_id_roundtrips_and_old_payload_deserializes() {
    let (conn, loan_id, _) = setup();
    let created = create_transaction_internal(&conn, loan_transfer_input(88849)).unwrap();
    let tx = get_transaction_internal(&conn, &created.id).unwrap();
    assert_eq!(tx.loan_id.as_deref(), Some(loan_id.as_str()));

    let normalized = NormalizedTransaction {
        kind: TransactionKind::Transfer,
        amount_cents: 88849,
        currency_code: "CNY".into(),
        amount_native_cents: 88849,
        fx_rate_used: None,
        fx_rate_source: None,
        account_id: Some("acc-loan-from".into()),
        to_account_id: Some("acc-loan-debt".into()),
        funding_account_id: None,
        funding: Vec::new(),
        purchases: Vec::new(),
        category_id: None,
        merchant_id: None,
        policy_id: None,
        loan_id: Some(loan_id.clone()),
        refund_of_transaction_id: None,
        note: None,
        source_order_no: None,
        date: "2026-01-01".into(),
    };
    let new_payload = serde_json::to_string(&normalized).unwrap();
    assert!(new_payload.contains("\"loan_id\":\"loan-1\""));
    let decoded: NormalizedTransaction = serde_json::from_str(&new_payload).unwrap();
    assert_eq!(decoded.loan_id.as_deref(), Some(loan_id.as_str()));

    let mut value: serde_json::Value = serde_json::from_str(&new_payload).unwrap();
    value.as_object_mut().unwrap().remove("loan_id");
    let old_payload = value.to_string();
    let decoded_old: NormalizedTransaction = serde_json::from_str(&old_payload).unwrap();
    assert_eq!(decoded_old.loan_id, None);
    assert_eq!(decoded_old.amount_cents, 88849);
}

#[test]
fn update_keeps_deleted_loan_history_ref_but_rejects_new_deleted_ref() {
    let (conn, loan_id, _) = setup();
    let created = create_transaction_internal(&conn, loan_transfer_input(88849)).unwrap();
    conn.execute("UPDATE loans SET is_deleted=1 WHERE id='loan-1'", [])
        .unwrap();

    let mut keep = loan_transfer_input(88849);
    keep.note = Some("改备注".into());
    update_transaction_internal(&conn, &created.id, keep).unwrap();
    let tx = get_transaction_internal(&conn, &created.id).unwrap();
    assert_eq!(tx.loan_id.as_deref(), Some(loan_id.as_str()));
    assert_eq!(tx.note.as_deref(), Some("改备注"));

    let mut rebind = loan_transfer_input(88849);
    rebind.loan_id = Some("loan-missing".into());
    let err = update_transaction_internal(&conn, &created.id, rebind).unwrap_err();
    assert_eq!(err.code(), Some("loan.not-active"));
}

#[test]
fn loan_id_rejected_on_income_kind() {
    let (conn, _, _) = setup();
    let mut input = make_input("acc-loan-from", TransactionKind::Income, 500, "2026-01-01");
    input.loan_id = Some("loan-1".into());
    let err = create_transaction_internal(&conn, input).unwrap_err();
    assert_eq!(err.code(), Some("transaction.loan-unsupported"));
}

#[test]
fn delete_one_loan_leg_keeps_other_leg() {
    let (conn, _, category_id) = setup();
    let payment = create_transaction_internal(&conn, loan_transfer_input(88849)).unwrap();
    let mut interest_input = make_input(
        "acc-loan-debt",
        TransactionKind::Expense,
        10000,
        "2026-01-01",
    );
    interest_input.category_id = Some(category_id);
    interest_input.loan_id = Some("loan-1".into());
    let interest = create_transaction_internal(&conn, interest_input).unwrap();

    delete_transaction_internal(&conn, &interest.id).unwrap();

    assert!(get_transaction_internal(&conn, &interest.id).is_err());
    let surviving = get_transaction_internal(&conn, &payment.id).unwrap();
    assert_eq!(surviving.amount_cents, 88849);
    assert_eq!(surviving.loan_id.as_deref(), Some("loan-1"));
}
