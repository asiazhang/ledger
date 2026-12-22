use ledger_accounts::{AccountInput, AccountType};
use ledger_loan::{
    CreateLoanInput, CreateLoanMode, DisbursementTarget, PayOccurrenceInput, RepaymentMethod,
};
use tauri::Manager;
use tauri_app_lib::commands::accounts::create_account;
use tauri_app_lib::commands::loan::{create_loan, get_loan, list_loans, pay_occurrence};
use tauri_app_lib::test_support::ScratchDir;

type AppHandle = tauri::AppHandle<tauri::test::MockRuntime>;

fn app_with_db() -> (AppHandle, ScratchDir) {
    let app = tauri::test::mock_app();
    ledger_accounts::balance::install_balance_refresh_hook();
    tauri_app_lib::transaction_wiring::install_all();
    ledger_loan::install_source_hook();
    let dir = ScratchDir::new("loan-commands-it");
    app.manage(ledger_infra::db::open_db_in(&dir).expect("文件库应可建"));
    (app.handle().clone(), dir)
}

fn seed_interest_category(app: &AppHandle) {
    let state = app.state::<ledger_infra::db::DbState>();
    let conn = state.conn.lock().expect("数据库锁应可获取");
    conn.execute(
        "INSERT INTO categories (id,name,kind,icon,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('cat-interest-loan-it','利息','expense',NULL,'2024-06-15T12:00:00Z','2024-06-15T12:00:00Z',1,'test-device',0)",
        [],
    )
    .expect("利息分类种子应写入成功");
}

async fn create_funding_account(app: &AppHandle) -> String {
    create_account(
        app.state(),
        app.clone(),
        AccountInput {
            name: "工资卡".into(),
            kind: AccountType::Bank,
            currency_code: "CNY".into(),
            initial_balance_cents: Some(2_000_000),
            credit_limit_cents: None,
            statement_day: None,
            due_day: None,
        },
    )
    .await
    .expect("资金账户应创建成功")
}

#[tokio::test]
async fn loan_commands_create_list_detail_pay_flow() {
    let (app, _dir) = app_with_db();
    seed_interest_category(&app);
    let funding = create_funding_account(&app).await;

    let created = create_loan(
        app.state(),
        app.clone(),
        CreateLoanInput {
            name: "住房贷款".into(),
            repayment_method: RepaymentMethod::EqualPayment,
            annual_rate_bps: 1200,
            total_periods: 12,
            repayment_day: 31,
            first_repayment_date: "2025-01-31".to_string(),
            interest_category_id: "cat-interest-loan-it".to_string(),
            default_payment_account_id: funding.clone(),
            mode: CreateLoanMode::NewDebtNewLoan {
                debt_account_name: "住房贷款债务".to_string(),
                currency_code: "CNY".to_string(),
                principal_cents: 1_000_000,
                disbursement: DisbursementTarget::FundingAccount {
                    account_id: funding.clone(),
                    date: "2025-01-01".to_string(),
                },
            },
        },
    )
    .await
    .expect("经命令建档应成功");
    assert!(created.disbursement_tx_id.is_some());

    let summaries = list_loans(app.state()).await.expect("经命令列表应成功");
    assert_eq!(summaries.len(), 1);
    assert_eq!(summaries[0].loan.id, created.loan_id);
    assert_eq!(summaries[0].remaining_principal_cents, 1_000_000);
    assert_eq!(summaries[0].next_due_date.as_deref(), Some("2025-01-31"));

    let detail = get_loan(app.state(), created.loan_id.clone())
        .await
        .expect("经命令详情应成功");
    assert_eq!(detail.occurrences.len(), 12);
    let first = detail.occurrences[0].clone();

    let paid = pay_occurrence(
        app.state(),
        app.clone(),
        first.id.clone(),
        PayOccurrenceInput {
            actual_payment_cents: None,
            actual_interest_cents: None,
            date: None,
        },
    )
    .await
    .expect("经命令还款应成功");
    assert_eq!(paid.occurrence_id, first.id);
    assert_eq!(paid.principal_cents, first.planned_principal_cents);

    let after = get_loan(app.state(), created.loan_id)
        .await
        .expect("还款后详情应成功");
    assert_eq!(after.occurrences[0].status.as_str(), "paid");
    assert_eq!(
        after.remaining_principal_cents,
        1_000_000 - first.planned_principal_cents
    );
}
