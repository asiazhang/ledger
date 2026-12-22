use chrono::NaiveDate;

use crate::{
    EngineError, LoanStatus, OccurrenceStatus, PlannedOccurrence, PrepaymentKind,
    PrepaymentStrategy, RateSegment, RepaymentMethod, ScheduleInput, ScheduleTerm,
    ShortenTermOutcome, build_schedule, days_in_month, due_date_for_offset, shorten_term,
};

fn date(s: &str) -> NaiveDate {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").expect("日期常量合法")
}

fn input(
    method: RepaymentMethod,
    principal: i64,
    start_period: i64,
    term: ScheduleTerm,
    segments: Vec<RateSegment>,
) -> ScheduleInput {
    ScheduleInput {
        method,
        start_principal_cents: principal,
        start_period_number: start_period,
        term,
        rate_segments: segments,
        first_repayment_date: date("2025-01-31"),
        repayment_day: 31,
    }
}

fn seg(period: i64, bps: i64) -> RateSegment {
    RateSegment {
        effective_from_period: period,
        annual_rate_bps: bps,
    }
}

fn assert_tail_invariant(rows: &[PlannedOccurrence], start_principal: i64) {
    let sum: i64 = rows.iter().map(|r| r.planned_principal_cents).sum();
    assert_eq!(
        sum, start_principal,
        "全部期次计划本金之和必须精确等于起算本金"
    );
    for r in rows {
        assert_eq!(
            r.planned_payment_cents,
            r.planned_principal_cents + r.planned_interest_cents,
            "每期月供必须等于本金加利息"
        );
        assert!(r.planned_principal_cents >= 0, "计划本金不得为负");
        assert!(r.planned_interest_cents >= 0, "计划利息不得为负");
    }
}

#[test]
fn 等额本息_已知年金表_逐期本息与尾差归零() {
    let rows = build_schedule(&input(
        RepaymentMethod::EqualPayment,
        1_000_000,
        1,
        ScheduleTerm::Periods(12),
        vec![seg(1, 1200)],
    ))
    .expect("计划生成成功");
    let expected: [(i64, i64, i64); 12] = [
        (78849, 10000, 88849),
        (79637, 9212, 88849),
        (80434, 8415, 88849),
        (81238, 7611, 88849),
        (82051, 6798, 88849),
        (82871, 5978, 88849),
        (83700, 5149, 88849),
        (84537, 4312, 88849),
        (85382, 3467, 88849),
        (86236, 2613, 88849),
        (87098, 1751, 88849),
        (87967, 880, 88847),
    ];
    assert_eq!(rows.len(), 12);
    for (row, (principal, interest, payment)) in rows.iter().zip(expected) {
        assert_eq!(row.planned_principal_cents, principal);
        assert_eq!(row.planned_interest_cents, interest);
        assert_eq!(row.planned_payment_cents, payment);
    }
    assert_tail_invariant(&rows, 1_000_000);
}

#[test]
fn 等额本金_已知表_本金均分尾差归末期() {
    let rows = build_schedule(&input(
        RepaymentMethod::EqualPrincipal,
        100_000,
        1,
        ScheduleTerm::Periods(3),
        vec![seg(1, 1200)],
    ))
    .expect("计划生成成功");
    let got: Vec<(i64, i64, i64)> = rows
        .iter()
        .map(|r| {
            (
                r.planned_principal_cents,
                r.planned_interest_cents,
                r.planned_payment_cents,
            )
        })
        .collect();
    assert_eq!(
        got,
        vec![
            (33333, 1000, 34333),
            (33333, 667, 34000),
            (33334, 333, 33667)
        ]
    );
    assert_tail_invariant(&rows, 100_000);
}

#[test]
fn 先息后本_每期只付利息末期一次还本() {
    let rows = build_schedule(&input(
        RepaymentMethod::InterestOnly,
        120_000,
        1,
        ScheduleTerm::Periods(12),
        vec![seg(1, 1200)],
    ))
    .expect("计划生成成功");
    assert_eq!(rows.len(), 12);
    for row in &rows[..11] {
        assert_eq!(row.planned_principal_cents, 0);
        assert_eq!(row.planned_interest_cents, 1200);
        assert_eq!(row.planned_payment_cents, 1200);
    }
    let last = rows.last().expect("末期存在");
    assert_eq!(last.planned_principal_cents, 120_000);
    assert_eq!(last.planned_interest_cents, 1200);
    assert_eq!(last.planned_payment_cents, 121_200);
    assert_tail_invariant(&rows, 120_000);
}

#[test]
fn 零利率_三种方式本金均分且利息恒零() {
    for method in [
        RepaymentMethod::EqualPayment,
        RepaymentMethod::EqualPrincipal,
        RepaymentMethod::InterestOnly,
    ] {
        let rows = build_schedule(&input(
            method,
            120_000,
            1,
            ScheduleTerm::Periods(12),
            vec![seg(1, 0)],
        ))
        .expect("零利率计划生成成功");
        assert!(rows.iter().all(|r| r.planned_interest_cents == 0));
        assert_tail_invariant(&rows, 120_000);
    }
    let rows = build_schedule(&input(
        RepaymentMethod::EqualPayment,
        120_000,
        1,
        ScheduleTerm::Periods(12),
        vec![seg(1, 0)],
    ))
    .expect("计划生成成功");
    assert!(rows.iter().all(|r| r.planned_payment_cents == 10_000));
}

#[test]
fn 单期贷款_三种方式均为本金加一期利息() {
    for method in [
        RepaymentMethod::EqualPayment,
        RepaymentMethod::EqualPrincipal,
        RepaymentMethod::InterestOnly,
    ] {
        let rows = build_schedule(&input(
            method,
            100_000,
            1,
            ScheduleTerm::Periods(1),
            vec![seg(1, 1200)],
        ))
        .expect("单期计划生成成功");
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].planned_principal_cents, 100_000);
        assert_eq!(rows[0].planned_interest_cents, 1000);
        assert_eq!(rows[0].planned_payment_cents, 101_000);
    }
}

#[test]
fn 三百六十期等额本息_首末期已知且本金和精确归零() {
    let rows = build_schedule(&input(
        RepaymentMethod::EqualPayment,
        36_000_000,
        1,
        ScheduleTerm::Periods(360),
        vec![seg(1, 360)],
    ))
    .expect("360 期计划生成成功");
    assert_eq!(rows.len(), 360);
    assert_eq!(rows[0].planned_principal_cents, 55_672);
    assert_eq!(rows[0].planned_interest_cents, 108_000);
    assert_eq!(rows[0].planned_payment_cents, 163_672);
    assert_eq!(rows[358].planned_payment_cents, 163_672);
    let last = rows.last().expect("末期存在");
    assert_eq!(last.planned_principal_cents, 163_382);
    assert_eq!(last.planned_interest_cents, 490);
    assert_eq!(last.period_number, 360);
    assert_tail_invariant(&rows, 36_000_000);
}

#[test]
fn 存量中途起算_起始期号大于一且本金按剩余期数均分() {
    let rows = build_schedule(&input(
        RepaymentMethod::EqualPrincipal,
        50_000,
        7,
        ScheduleTerm::Periods(6),
        vec![seg(1, 1200)],
    ))
    .expect("存量计划生成成功");
    let periods: Vec<i64> = rows.iter().map(|r| r.period_number).collect();
    assert_eq!(periods, vec![7, 8, 9, 10, 11, 12]);
    let principals: Vec<i64> = rows.iter().map(|r| r.planned_principal_cents).collect();
    assert_eq!(principals, vec![8333, 8333, 8333, 8333, 8333, 8335]);
    let interests: Vec<i64> = rows.iter().map(|r| r.planned_interest_cents).collect();
    assert_eq!(interests, vec![500, 417, 333, 250, 167, 83]);
    assert_tail_invariant(&rows, 50_000);
}

#[test]
fn 分段利率_等额本息在利率生效期按剩余本金与剩余期数重定价() {
    let rows = build_schedule(&input(
        RepaymentMethod::EqualPayment,
        120_000,
        1,
        ScheduleTerm::Periods(12),
        vec![seg(1, 1200), seg(7, 600)],
    ))
    .expect("分段利率计划生成成功");
    let payments: Vec<i64> = rows.iter().map(|r| r.planned_payment_cents).collect();
    assert_eq!(
        payments,
        vec![
            10662, 10662, 10662, 10662, 10662, 10662, 10479, 10479, 10479, 10479, 10479, 10480
        ]
    );
    assert_eq!(rows[6].planned_interest_cents, 309);
    assert_eq!(rows[6].planned_principal_cents, 10170);
    assert_tail_invariant(&rows, 120_000);
}

#[test]
fn 原月供重算_按固定月供推导期数并生成计划() {
    let rows = build_schedule(&input(
        RepaymentMethod::EqualPayment,
        1_000_000,
        1,
        ScheduleTerm::FixedPayment(88_849),
        vec![seg(1, 1200)],
    ))
    .expect("固定月供计划生成成功");
    assert_eq!(rows.len(), 12);
    let last = rows.last().expect("末期存在");
    assert_eq!(last.planned_payment_cents, 88_847);
    assert_tail_invariant(&rows, 1_000_000);
}

#[test]
fn 缩短期限_月供可覆盖时生成更短计划() {
    let outcome = shorten_term(
        &input(
            RepaymentMethod::EqualPayment,
            120_000,
            1,
            ScheduleTerm::FixedPayment(20_000),
            vec![seg(1, 1200)],
        ),
        12,
    )
    .expect("缩短期限计算成功");
    let ShortenTermOutcome::Shortened(rows) = outcome else {
        panic!("应返回已缩短结果");
    };
    assert_eq!(rows.len(), 7);
    assert_eq!(rows[0].planned_principal_cents, 18_800);
    assert_eq!(rows[0].planned_interest_cents, 1200);
    assert_tail_invariant(&rows, 120_000);
}

#[test]
fn 缩短期限_反推期数不减时返回显式信号而非计划() {
    let outcome = shorten_term(
        &input(
            RepaymentMethod::EqualPayment,
            120_000,
            1,
            ScheduleTerm::FixedPayment(10_000),
            vec![seg(1, 1200)],
        ),
        12,
    )
    .expect("缩短期限计算成功");
    let ShortenTermOutcome::NotShortened {
        required_periods,
        remaining_periods,
    } = outcome
    else {
        panic!("应返回未缩短信号");
    };
    assert_eq!(required_periods, 13);
    assert_eq!(remaining_periods, 12);
}

#[test]
fn 缩短期限_月供不覆盖利息时返回特殊信号() {
    let outcome = shorten_term(
        &input(
            RepaymentMethod::EqualPayment,
            120_000,
            1,
            ScheduleTerm::FixedPayment(2000),
            vec![seg(1, 2400)],
        ),
        12,
    )
    .expect("缩短期限计算成功");
    let ShortenTermOutcome::NotShortened {
        required_periods, ..
    } = outcome
    else {
        panic!("应返回未缩短信号");
    };
    assert_eq!(required_periods, i64::MAX);
}

#[test]
fn 月末钳制_31号在小月派生月末且次月恢复原日() {
    let first = date("2025-01-31");
    assert_eq!(due_date_for_offset(first, 31, 0), date("2025-01-31"));
    assert_eq!(due_date_for_offset(first, 31, 1), date("2025-02-28"));
    assert_eq!(due_date_for_offset(first, 31, 2), date("2025-03-31"));
    assert_eq!(due_date_for_offset(first, 31, 3), date("2025-04-30"));
    assert_eq!(due_date_for_offset(first, 31, 13), date("2026-02-28"));
}

#[test]
fn 月末钳制_闰年二月派生29号且平年28号() {
    let leap_first = date("2024-01-31");
    assert_eq!(due_date_for_offset(leap_first, 31, 1), date("2024-02-29"));
    assert_eq!(due_date_for_offset(leap_first, 30, 1), date("2024-02-29"));
    assert_eq!(due_date_for_offset(leap_first, 29, 1), date("2024-02-29"));
    let plain_first = date("2025-01-29");
    assert_eq!(due_date_for_offset(plain_first, 29, 1), date("2025-02-28"));
    assert_eq!(days_in_month(2024, 2), 29);
    assert_eq!(days_in_month(2025, 2), 28);
    assert_eq!(days_in_month(2025, 4), 30);
    assert_eq!(days_in_month(2025, 1), 31);
}

#[test]
fn 计划到期日_逐期按还款日钳制派生() {
    let rows = build_schedule(&input(
        RepaymentMethod::EqualPrincipal,
        100_000,
        1,
        ScheduleTerm::Periods(3),
        vec![seg(1, 0)],
    ))
    .expect("计划生成成功");
    let dues: Vec<NaiveDate> = rows.iter().map(|r| r.due_date).collect();
    assert_eq!(
        dues,
        vec![date("2025-01-31"), date("2025-02-28"), date("2025-03-31")]
    );
}

#[test]
fn 尾差不变量_极端利率与期数组合全覆盖() {
    let cases: [(i64, i64, i64); 6] = [
        (120_000, 1, 12),
        (120_000, 37, 12),
        (120_000, 2400, 12),
        (999_983, 499, 360),
        (50_001, 1200, 7),
        (123_457, 0, 360),
    ];
    for method in [
        RepaymentMethod::EqualPayment,
        RepaymentMethod::EqualPrincipal,
        RepaymentMethod::InterestOnly,
    ] {
        for (principal, bps, periods) in cases {
            let rows = build_schedule(&input(
                method,
                principal,
                1,
                ScheduleTerm::Periods(periods),
                vec![seg(1, bps)],
            ))
            .expect("极端组合计划生成成功");
            assert_eq!(rows.len() as i64, periods);
            assert_tail_invariant(&rows, principal);
        }
    }
}

#[test]
fn 非法入参_返回码化错误而非计划() {
    let zero_principal = build_schedule(&input(
        RepaymentMethod::EqualPayment,
        0,
        1,
        ScheduleTerm::Periods(12),
        vec![seg(1, 1200)],
    ));
    assert!(matches!(
        zero_principal,
        Err(EngineError::NonPositivePrincipal)
    ));

    let zero_periods = build_schedule(&input(
        RepaymentMethod::EqualPayment,
        120_000,
        1,
        ScheduleTerm::Periods(0),
        vec![seg(1, 1200)],
    ));
    assert!(matches!(zero_periods, Err(EngineError::InvalidPeriods)));

    let mut bad_day = input(
        RepaymentMethod::EqualPayment,
        120_000,
        1,
        ScheduleTerm::Periods(12),
        vec![seg(1, 1200)],
    );
    bad_day.repayment_day = 32;
    assert!(matches!(
        build_schedule(&bad_day),
        Err(EngineError::InvalidRepaymentDay(32))
    ));

    let empty_segments = build_schedule(&input(
        RepaymentMethod::EqualPayment,
        120_000,
        1,
        ScheduleTerm::Periods(12),
        vec![],
    ));
    assert!(matches!(
        empty_segments,
        Err(EngineError::EmptyRateSegments)
    ));

    let negative_rate = build_schedule(&input(
        RepaymentMethod::EqualPayment,
        120_000,
        1,
        ScheduleTerm::Periods(12),
        vec![seg(1, -1)],
    ));
    assert!(matches!(negative_rate, Err(EngineError::InvalidRate(-1))));

    let uncovered = build_schedule(&input(
        RepaymentMethod::EqualPayment,
        120_000,
        7,
        ScheduleTerm::Periods(6),
        vec![seg(10, 1200)],
    ));
    assert!(matches!(
        uncovered,
        Err(EngineError::RateSegmentNotCoveringStart)
    ));

    let fixed_on_principal = build_schedule(&input(
        RepaymentMethod::EqualPrincipal,
        120_000,
        1,
        ScheduleTerm::FixedPayment(10_000),
        vec![seg(1, 1200)],
    ));
    assert!(matches!(
        fixed_on_principal,
        Err(EngineError::FixedPaymentRequiresEqualPayment)
    ));
}

#[test]
fn 枚举五件套_字符串往返与非法值拒绝() {
    assert_eq!(
        RepaymentMethod::parse("equal_payment").expect("合法还款方式"),
        RepaymentMethod::EqualPayment
    );
    assert_eq!(RepaymentMethod::EqualPrincipal.as_str(), "equal_principal");
    assert_eq!(RepaymentMethod::InterestOnly.as_str(), "interest_only");
    assert!(RepaymentMethod::parse("balloon").is_err());
    assert_eq!(LoanStatus::Active.as_str(), "active");
    assert_eq!(
        LoanStatus::parse("paid_off").expect("合法贷款状态"),
        LoanStatus::PaidOff
    );
    assert_eq!(OccurrenceStatus::Pending.as_str(), "pending");
    assert_eq!(
        OccurrenceStatus::parse("cancelled").expect("合法期次状态"),
        OccurrenceStatus::Cancelled
    );
    assert_eq!(PrepaymentKind::Partial.as_str(), "partial");
    assert_eq!(
        PrepaymentKind::parse("full_settlement").expect("合法预付类型"),
        PrepaymentKind::FullSettlement
    );
    assert_eq!(PrepaymentStrategy::ShortenTerm.as_str(), "shorten_term");
    assert_eq!(
        PrepaymentStrategy::parse("reduce_payment").expect("合法预付策略"),
        PrepaymentStrategy::ReducePayment
    );
    assert!(LoanStatus::parse("closed").is_err());
    assert!(OccurrenceStatus::parse("failed").is_err());
}

#[test]
fn 迁移后_贷款表无剩余本金列且活跃唯一索引为部分索引() {
    let conn = tauri_app_lib::test_support::open();
    let mut stmt = conn
        .prepare("PRAGMA table_info(loans)")
        .expect("读取 loans 列信息");
    let columns: Vec<String> = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .expect("枚举 loans 列")
        .collect::<Result<_, _>>()
        .expect("读取 loans 列名");
    assert!(!columns.is_empty(), "loans 表必须在 V043 后存在");
    assert!(
        columns.iter().all(|c| !c.contains("remaining_principal")),
        "loans 表不得持久化剩余本金列，实际列: {columns:?}"
    );
    for required in [
        "debt_account_id",
        "default_payment_account_id",
        "interest_category_id",
        "repayment_method",
        "initial_principal_cents",
        "annual_rate_bps",
        "total_periods",
        "repayment_day",
        "first_repayment_date",
        "status",
        "is_deleted",
        "version",
        "device_id",
    ] {
        assert!(columns.iter().any(|c| c == required), "缺列 {required}");
    }

    let index_sql: Option<String> = conn
        .query_row(
            "SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name='loans' \
             AND sql LIKE '%debt_account_id%'",
            [],
            |row| row.get(0),
        )
        .ok();
    let index_sql = index_sql.expect("活跃贷款 1:1 唯一索引必须存在");
    let normalized: String = index_sql.chars().filter(|c| *c != ' ').collect();
    assert!(
        normalized.contains("WHEREis_deleted=0ANDstatus='active'"),
        "唯一索引必须限定未软删且 active，实际: {index_sql}"
    );

    let mut tx_stmt = conn
        .prepare("PRAGMA table_info(transactions)")
        .expect("读取 transactions 列信息");
    let tx_columns: Vec<String> = tx_stmt
        .query_map([], |row| row.get::<_, String>(1))
        .expect("枚举 transactions 列")
        .collect::<Result<_, _>>()
        .expect("读取 transactions 列名");
    assert!(
        tx_columns.iter().any(|c| c == "loan_id"),
        "transactions 必须带 loan_id 列"
    );
}

use ledger_accounts::{AccountInput, AccountType};
use ledger_infra::error::AppError;
use rusqlite::{Connection, params};

use crate::crud::{
    cancel_paid_occurrence, change_default_payment_account, create_loan, delete_loan, get_loan,
    list_occurrences, pay_occurrence, remaining_principal_cents,
};
use crate::model::{
    CreateLoanInput, CreateLoanMode, DisbursementTarget, LoanOccurrence, PayOccurrenceInput,
};

fn error_code(err: &AppError) -> String {
    err.code().expect("码化错误必须带错误码").to_string()
}

fn seed_expense_category(conn: &Connection, id: &str, kind: &str) {
    conn.execute(
        "INSERT INTO categories (id,name,kind,icon,created_at,updated_at,version,device_id,is_deleted) \
         VALUES (?1,?2,?3,NULL,'2024-06-15T12:00:00Z','2024-06-15T12:00:00Z',1,'test-device',0)",
        params![id, id, kind],
    )
    .expect("种子分类写入成功");
}

fn make_account(
    conn: &Connection,
    name: &str,
    kind: AccountType,
    currency: &str,
    initial: i64,
) -> String {
    ledger_accounts::create_account(
        conn,
        AccountInput {
            name: name.to_string(),
            kind,
            currency_code: currency.to_string(),
            initial_balance_cents: Some(initial),
            credit_limit_cents: None,
            statement_day: None,
            due_day: None,
        },
    )
    .expect("测试账户创建成功")
}

fn cached(conn: &Connection, account_id: &str) -> i64 {
    ledger_accounts::balance::cached_balance(conn, account_id).expect("余额缓存行必须存在")
}

fn notify() -> impl FnMut() {
    || {}
}

fn base_c_input(payment_account: &str, interest_category: &str) -> CreateLoanInput {
    CreateLoanInput {
        name: "住房贷款".to_string(),
        repayment_method: RepaymentMethod::EqualPayment,
        annual_rate_bps: 1200,
        total_periods: 12,
        repayment_day: 31,
        first_repayment_date: "2025-01-31".to_string(),
        interest_category_id: interest_category.to_string(),
        default_payment_account_id: payment_account.to_string(),
        mode: CreateLoanMode::NewDebtNewLoan {
            debt_account_name: "住房贷款债务".to_string(),
            currency_code: "CNY".to_string(),
            principal_cents: 1_000_000,
            disbursement: DisbursementTarget::FundingAccount {
                account_id: payment_account.to_string(),
                date: "2025-01-01".to_string(),
            },
        },
    }
}

fn setup_c_loan() -> (Connection, String, String, String) {
    let conn = tauri_app_lib::test_support::open();
    seed_expense_category(&conn, "cat-interest", "expense");
    let funding = make_account(&conn, "工资卡", AccountType::Bank, "CNY", 2_000_000);
    let mut input = base_c_input(&funding, "cat-interest");
    if let CreateLoanMode::NewDebtNewLoan {
        disbursement: DisbursementTarget::FundingAccount { account_id, .. },
        ..
    } = &mut input.mode
    {
        *account_id = funding.clone();
    }
    let result = create_loan(&conn, input, &mut notify()).expect("路径丙建档成功");
    (conn, result.loan_id, result.debt_account_id, funding)
}

fn tx_row(
    conn: &Connection,
    tx_id: &str,
) -> (
    String,
    Option<String>,
    Option<String>,
    i64,
    Option<String>,
    i64,
) {
    conn.query_row(
        "SELECT kind,account_id,to_account_id,amount_cents,category_id,is_deleted FROM transactions WHERE id=?1",
        params![tx_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
    )
    .expect("流水行必须存在")
}

#[test]
fn 路径丙_放款入本人账户_期次生成与放款流水方向正确() {
    let (conn, loan_id, debt_id, funding) = setup_c_loan();
    assert_eq!(cached(&conn, &debt_id), -1_000_000);
    assert_eq!(cached(&conn, &funding), 3_000_000);
    let occs = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    assert_eq!(occs.len(), 12);
    assert_eq!(occs[0].planned_principal_cents, 78_849);
    assert_eq!(occs[0].planned_interest_cents, 10_000);
    assert_eq!(occs[0].planned_payment_cents, 88_849);
    assert_eq!(occs[0].due_date, "2025-01-31");
    assert_eq!(occs[1].due_date, "2025-02-28");
    assert_eq!(occs[2].due_date, "2025-03-31");
    assert_eq!(
        occs.iter().map(|o| o.planned_principal_cents).sum::<i64>(),
        1_000_000
    );
    let loan_id_on_leg: String = conn
        .query_row(
            "SELECT loan_id FROM transactions WHERE account_id=?1 AND to_account_id=?2 AND kind='transfer'",
            params![debt_id, funding],
            |r| r.get(0),
        )
        .expect("放款流水必须存在");
    assert_eq!(loan_id_on_leg, loan_id);
}

#[test]
fn 路径丙_直付黑洞_放款流水入隐藏账户() {
    let conn = tauri_app_lib::test_support::open();
    seed_expense_category(&conn, "cat-interest", "expense");
    let funding = make_account(&conn, "工资卡", AccountType::Bank, "CNY", 2_000_000);
    let mut input = base_c_input(&funding, "cat-interest");
    input.mode = CreateLoanMode::NewDebtNewLoan {
        debt_account_name: "直付债务".to_string(),
        currency_code: "CNY".to_string(),
        principal_cents: 500_000,
        disbursement: DisbursementTarget::BlackHole {
            date: "2025-01-01".to_string(),
        },
    };
    let result = create_loan(&conn, input, &mut notify()).expect("黑洞放款建档成功");
    let tx_id = result.disbursement_tx_id.expect("放款流水编号必须回传");
    let (kind, from, to, amount, _cat, deleted) = tx_row(&conn, &tx_id);
    assert_eq!(kind, "transfer");
    assert_eq!(from.as_deref(), Some(result.debt_account_id.as_str()));
    assert_eq!(amount, 500_000);
    assert_eq!(deleted, 0);
    let hidden: i64 = conn
        .query_row(
            "SELECT is_hidden FROM accounts WHERE id=?1",
            params![to.unwrap()],
            |r| r.get(0),
        )
        .expect("黑洞账户必须存在");
    assert_eq!(hidden, 1);
    assert_eq!(cached(&conn, &result.debt_account_id), -500_000);
    assert_eq!(cached(&conn, &funding), 2_000_000);
}

#[test]
fn 路径乙_新债务账户中途接入_期初负余额且无黑洞流水() {
    let conn = tauri_app_lib::test_support::open();
    seed_expense_category(&conn, "cat-interest", "expense");
    let funding = make_account(&conn, "工资卡", AccountType::Bank, "CNY", 2_000_000);
    let input = CreateLoanInput {
        name: "存量房贷".to_string(),
        repayment_method: RepaymentMethod::EqualPrincipal,
        annual_rate_bps: 1200,
        total_periods: 3,
        repayment_day: 15,
        first_repayment_date: "2025-02-15".to_string(),
        interest_category_id: "cat-interest".to_string(),
        default_payment_account_id: funding.clone(),
        mode: CreateLoanMode::NewDebtMidStream {
            debt_account_name: "存量债务".to_string(),
            currency_code: "CNY".to_string(),
            remaining_principal_cents: 100_000,
        },
    };
    let result = create_loan(&conn, input, &mut notify()).expect("路径乙建档成功");
    assert!(result.disbursement_tx_id.is_none());
    assert!(result.discrepancy.is_none());
    let initial: i64 = conn
        .query_row(
            "SELECT initial_balance_cents FROM accounts WHERE id=?1",
            params![result.debt_account_id],
            |r| r.get(0),
        )
        .expect("债务账户必须存在");
    assert_eq!(initial, -100_000);
    assert_eq!(cached(&conn, &result.debt_account_id), -100_000);
    assert_eq!(cached(&conn, &funding), 2_000_000);
    let leg_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM transactions WHERE loan_id=?1",
            params![result.loan_id],
            |r| r.get(0),
        )
        .expect("流水计数可读");
    assert_eq!(leg_count, 0);
    let occs = list_occurrences(&conn, &result.loan_id).expect("期次列表可读");
    assert_eq!(occs.len(), 3);
    assert_eq!(occs[0].planned_principal_cents, 33_333);
    assert_eq!(occs[2].planned_principal_cents, 33_334);
    assert_eq!(
        occs.iter().map(|o| o.planned_principal_cents).sum::<i64>(),
        100_000
    );
}

#[test]
fn 路径甲_绑定已有债务账户_一致时无差额且余额不动() {
    let conn = tauri_app_lib::test_support::open();
    seed_expense_category(&conn, "cat-interest", "expense");
    let funding = make_account(&conn, "工资卡", AccountType::Bank, "CNY", 2_000_000);
    let debt = make_account(&conn, "已有债务", AccountType::Debt, "CNY", -800_000);
    let input = CreateLoanInput {
        name: "绑定贷款".to_string(),
        repayment_method: RepaymentMethod::InterestOnly,
        annual_rate_bps: 1200,
        total_periods: 12,
        repayment_day: 10,
        first_repayment_date: "2025-02-10".to_string(),
        interest_category_id: "cat-interest".to_string(),
        default_payment_account_id: funding.clone(),
        mode: CreateLoanMode::BindExisting {
            debt_account_id: debt.clone(),
            remaining_principal_cents: 800_000,
        },
    };
    let result = create_loan(&conn, input, &mut notify()).expect("路径甲建档成功");
    assert!(result.discrepancy.is_none());
    assert_eq!(cached(&conn, &debt), -800_000);
    let occs = list_occurrences(&conn, &result.loan_id).expect("期次列表可读");
    assert_eq!(occs.len(), 12);
    assert_eq!(occs[0].planned_principal_cents, 0);
    assert_eq!(occs[0].planned_interest_cents, 8_000);
    assert_eq!(occs[11].planned_principal_cents, 800_000);
}

#[test]
fn 路径甲_余额与录入剩余不一致_返回差额提示且不调账() {
    let conn = tauri_app_lib::test_support::open();
    seed_expense_category(&conn, "cat-interest", "expense");
    let funding = make_account(&conn, "工资卡", AccountType::Bank, "CNY", 2_000_000);
    let debt = make_account(&conn, "已有债务", AccountType::Debt, "CNY", -700_000);
    let input = CreateLoanInput {
        name: "差额贷款".to_string(),
        repayment_method: RepaymentMethod::EqualPayment,
        annual_rate_bps: 1200,
        total_periods: 12,
        repayment_day: 10,
        first_repayment_date: "2025-02-10".to_string(),
        interest_category_id: "cat-interest".to_string(),
        default_payment_account_id: funding.clone(),
        mode: CreateLoanMode::BindExisting {
            debt_account_id: debt.clone(),
            remaining_principal_cents: 800_000,
        },
    };
    let result = create_loan(&conn, input, &mut notify()).expect("差额绑定仍可建档");
    let discrepancy = result.discrepancy.expect("差额必须显式提示");
    assert_eq!(discrepancy.debt_balance_cents, -700_000);
    assert_eq!(discrepancy.entered_remaining_principal_cents, 800_000);
    assert_eq!(discrepancy.difference_cents, 100_000);
    assert_eq!(cached(&conn, &debt), -700_000);
    assert_eq!(
        remaining_principal_cents(&conn, &result.loan_id).expect("剩余本金可读"),
        700_000
    );
}

#[test]
fn 守卫_扣款账户币种不一致_报码化错误() {
    let conn = tauri_app_lib::test_support::open();
    seed_expense_category(&conn, "cat-interest", "expense");
    let usd = make_account(&conn, "美元卡", AccountType::Bank, "USD", 2_000_000);
    let mut input = base_c_input(&usd, "cat-interest");
    input.default_payment_account_id = usd.clone();
    if let CreateLoanMode::NewDebtNewLoan {
        disbursement: DisbursementTarget::FundingAccount { account_id, .. },
        ..
    } = &mut input.mode
    {
        *account_id = usd.clone();
    }
    let err = create_loan(&conn, input, &mut notify()).expect_err("币种不一致必须被拒绝");
    assert_eq!(error_code(&err), "loan.payment-account-currency-mismatch");
}

#[test]
fn 守卫_黑洞作扣款账户_报码化错误() {
    let conn = tauri_app_lib::test_support::open();
    seed_expense_category(&conn, "cat-interest", "expense");
    let (black_hole, _) =
        ledger_accounts::ensure_black_hole_account(&conn, "CNY").expect("黑洞账户可确保存在");
    let input = base_c_input(&black_hole, "cat-interest");
    let err = create_loan(&conn, input, &mut notify()).expect_err("黑洞扣款必须被拒绝");
    assert_eq!(error_code(&err), "loan.payment-account-black-hole");
}

#[test]
fn 守卫_已删除扣款账户_报码化错误() {
    let conn = tauri_app_lib::test_support::open();
    seed_expense_category(&conn, "cat-interest", "expense");
    let funding = make_account(&conn, "将删卡", AccountType::Bank, "CNY", 1000);
    ledger_accounts::delete_account(&conn, &funding).expect("测试账户删除成功");
    let mut input = base_c_input(&funding, "cat-interest");
    input.mode = CreateLoanMode::NewDebtMidStream {
        debt_account_name: "债务".to_string(),
        currency_code: "CNY".to_string(),
        remaining_principal_cents: 100_000,
    };
    let err = create_loan(&conn, input, &mut notify()).expect_err("已删扣款账户必须被拒绝");
    assert_eq!(error_code(&err), "loan.payment-account-not-active");
}

#[test]
fn 守卫_重复绑定活跃债务账户_一比一报码化错误() {
    let conn = tauri_app_lib::test_support::open();
    seed_expense_category(&conn, "cat-interest", "expense");
    let funding = make_account(&conn, "工资卡", AccountType::Bank, "CNY", 2_000_000);
    let debt = make_account(&conn, "已有债务", AccountType::Debt, "CNY", -800_000);
    let mk = || CreateLoanInput {
        name: "重复绑定".to_string(),
        repayment_method: RepaymentMethod::EqualPayment,
        annual_rate_bps: 600,
        total_periods: 6,
        repayment_day: 10,
        first_repayment_date: "2025-02-10".to_string(),
        interest_category_id: "cat-interest".to_string(),
        default_payment_account_id: funding.clone(),
        mode: CreateLoanMode::BindExisting {
            debt_account_id: debt.clone(),
            remaining_principal_cents: 800_000,
        },
    };
    create_loan(&conn, mk(), &mut notify()).expect("首次绑定成功");
    let err = create_loan(&conn, mk(), &mut notify()).expect_err("重复绑定必须被拒绝");
    assert_eq!(error_code(&err), "loan.debt-account-already-bound");
}

#[test]
fn 守卫_绑定非债务账户与自扣款与坏分类_各报码化错误() {
    let conn = tauri_app_lib::test_support::open();
    seed_expense_category(&conn, "cat-interest", "expense");
    seed_expense_category(&conn, "cat-income", "income");
    let funding = make_account(&conn, "工资卡", AccountType::Bank, "CNY", 2_000_000);
    let debt = make_account(&conn, "已有债务", AccountType::Debt, "CNY", -800_000);
    let mut not_debt = base_c_input(&funding, "cat-interest");
    not_debt.mode = CreateLoanMode::BindExisting {
        debt_account_id: funding.clone(),
        remaining_principal_cents: 800_000,
    };
    let err = create_loan(&conn, not_debt, &mut notify()).expect_err("非债务绑定必须被拒绝");
    assert_eq!(error_code(&err), "loan.debt-account-not-debt");
    let mut self_pay = base_c_input(&debt, "cat-interest");
    self_pay.mode = CreateLoanMode::BindExisting {
        debt_account_id: debt.clone(),
        remaining_principal_cents: 800_000,
    };
    let err = create_loan(&conn, self_pay, &mut notify()).expect_err("自扣款必须被拒绝");
    assert_eq!(error_code(&err), "loan.payment-account-is-debt-account");
    let mut bad_cat = base_c_input(&funding, "cat-income");
    bad_cat.mode = CreateLoanMode::NewDebtMidStream {
        debt_account_name: "债务".to_string(),
        currency_code: "CNY".to_string(),
        remaining_principal_cents: 100_000,
    };
    let err = create_loan(&conn, bad_cat, &mut notify()).expect_err("收入分类必须被拒绝");
    assert_eq!(error_code(&err), "loan.interest-category-invalid");
}

#[test]
fn 接线验收_移除余额重算则变红_还款双流水后缓存余额精确对账() {
    let (conn, loan_id, debt_id, funding) = setup_c_loan();
    let occs = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    let result = pay_occurrence(
        &conn,
        &occs[0].id,
        PayOccurrenceInput::default(),
        &mut notify(),
    )
    .expect("首期还款成功");
    assert_eq!(result.payment_cents, 88_849);
    assert_eq!(result.interest_cents, 10_000);
    assert_eq!(result.principal_cents, 78_849);
    assert_eq!(cached(&conn, &debt_id), -921_151);
    assert_eq!(cached(&conn, &funding), 2_911_151);
    assert_eq!(
        remaining_principal_cents(&conn, &loan_id).expect("剩余本金可读"),
        921_151
    );
    let transfer_out: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM transactions WHERE loan_id=?1 AND kind='transfer' AND account_id=?2 AND is_deleted=0",
            params![loan_id, funding],
            |r| r.get(0),
        )
        .expect("转账计数可读");
    assert_eq!(transfer_out, 1);
    let (_, from, to, amount, _cat, _) = tx_row(&conn, &result.payment_tx_id);
    assert_eq!(from.as_deref(), Some(funding.as_str()));
    assert_eq!(to.as_deref(), Some(debt_id.as_str()));
    assert_eq!(amount, 88_849);
    let interest_tx = result.interest_tx_id.expect("利息腿必须生成");
    let (_, acc, _to, i_amount, i_cat, _) = tx_row(&conn, &interest_tx);
    assert_eq!(acc.as_deref(), Some(debt_id.as_str()));
    assert_eq!(i_amount, 10_000);
    assert_eq!(i_cat.as_deref(), Some("cat-interest"));
    let loan_on_expense: Option<String> = conn
        .query_row(
            "SELECT loan_id FROM transactions WHERE id=?1",
            params![interest_tx],
            |r| r.get(0),
        )
        .expect("利息腿可读");
    assert_eq!(loan_on_expense.as_deref(), Some(loan_id.as_str()));
    let occ_after = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    assert_eq!(occ_after[0].status, OccurrenceStatus::Paid);
    assert_eq!(
        occ_after[0].payment_tx_id.as_deref(),
        Some(result.payment_tx_id.as_str())
    );
}

#[test]
fn 还款_零利息_跳过利息腿() {
    let conn = tauri_app_lib::test_support::open();
    seed_expense_category(&conn, "cat-interest", "expense");
    let funding = make_account(&conn, "工资卡", AccountType::Bank, "CNY", 2_000_000);
    let input = CreateLoanInput {
        name: "零息贷款".to_string(),
        repayment_method: RepaymentMethod::EqualPayment,
        annual_rate_bps: 0,
        total_periods: 12,
        repayment_day: 10,
        first_repayment_date: "2025-02-10".to_string(),
        interest_category_id: "cat-interest".to_string(),
        default_payment_account_id: funding.clone(),
        mode: CreateLoanMode::NewDebtMidStream {
            debt_account_name: "零息债务".to_string(),
            currency_code: "CNY".to_string(),
            remaining_principal_cents: 120_000,
        },
    };
    let created = create_loan(&conn, input, &mut notify()).expect("零息建档成功");
    let occs = list_occurrences(&conn, &created.loan_id).expect("期次列表可读");
    let result = pay_occurrence(
        &conn,
        &occs[0].id,
        PayOccurrenceInput::default(),
        &mut notify(),
    )
    .expect("零息还款成功");
    assert_eq!(result.interest_cents, 0);
    assert!(result.interest_tx_id.is_none());
    let expense_legs: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM transactions WHERE loan_id=?1 AND kind='expense'",
            params![created.loan_id],
            |r| r.get(0),
        )
        .expect("利息腿计数可读");
    assert_eq!(expense_legs, 0);
    assert_eq!(cached(&conn, &created.debt_account_id), -110_000);
}

#[test]
fn 还款_实扣微调_剩余期次重算本金和等于剩余债务() {
    let (conn, loan_id, debt_id, _funding) = setup_c_loan();
    let occs = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    pay_occurrence(
        &conn,
        &occs[0].id,
        PayOccurrenceInput {
            actual_payment_cents: Some(93_849),
            actual_interest_cents: None,
            date: None,
        },
        &mut notify(),
    )
    .expect("微调还款成功");
    assert_eq!(cached(&conn, &debt_id), -916_151);
    let after = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    let pending: Vec<_> = after
        .iter()
        .filter(|o| o.status == OccurrenceStatus::Pending)
        .collect();
    assert_eq!(pending.len(), 11);
    assert_eq!(
        pending
            .iter()
            .map(|o| o.planned_principal_cents)
            .sum::<i64>(),
        916_151
    );
}

#[test]
fn 还款_利息大于月供_报码化错误() {
    let (conn, loan_id, _debt_id, _funding) = setup_c_loan();
    let occs = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    let err = pay_occurrence(
        &conn,
        &occs[0].id,
        PayOccurrenceInput {
            actual_payment_cents: Some(5_000),
            actual_interest_cents: Some(6_000),
            date: None,
        },
        &mut notify(),
    )
    .expect_err("利息大于月供必须被拒绝");
    assert_eq!(error_code(&err), "loan.interest-exceeds-payment");
}

#[test]
fn 还款_末期还清_债务精确归零并自动结清() {
    let conn = tauri_app_lib::test_support::open();
    seed_expense_category(&conn, "cat-interest", "expense");
    let funding = make_account(&conn, "工资卡", AccountType::Bank, "CNY", 2_000_000);
    let input = CreateLoanInput {
        name: "短贷".to_string(),
        repayment_method: RepaymentMethod::EqualPayment,
        annual_rate_bps: 0,
        total_periods: 2,
        repayment_day: 10,
        first_repayment_date: "2025-02-10".to_string(),
        interest_category_id: "cat-interest".to_string(),
        default_payment_account_id: funding.clone(),
        mode: CreateLoanMode::NewDebtMidStream {
            debt_account_name: "短贷债务".to_string(),
            currency_code: "CNY".to_string(),
            remaining_principal_cents: 100_000,
        },
    };
    let created = create_loan(&conn, input, &mut notify()).expect("短贷建档成功");
    for occ_id in list_occurrences(&conn, &created.loan_id)
        .expect("期次可读")
        .iter()
        .map(|o| o.id.clone())
        .collect::<Vec<_>>()
    {
        pay_occurrence(&conn, &occ_id, PayOccurrenceInput::default(), &mut notify())
            .expect("逐期还款成功");
    }
    assert_eq!(cached(&conn, &created.debt_account_id), 0);
    assert_eq!(
        get_loan(&conn, &created.loan_id).expect("贷款可读").status,
        LoanStatus::PaidOff
    );
}

#[test]
fn 撤销_已还期次双腿软删_余额恢复且期次退回待还() {
    let (conn, loan_id, debt_id, funding) = setup_c_loan();
    let occs = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    let paid = pay_occurrence(
        &conn,
        &occs[0].id,
        PayOccurrenceInput::default(),
        &mut notify(),
    )
    .expect("首期还款成功");
    let interest_tx = paid.interest_tx_id.expect("利息腿必须生成");
    cancel_paid_occurrence(&conn, &occs[0].id, &mut notify()).expect("撤销成功");
    assert_eq!(tx_row(&conn, &paid.payment_tx_id).5, 1);
    assert_eq!(tx_row(&conn, &interest_tx).5, 1);
    assert_eq!(cached(&conn, &debt_id), -1_000_000);
    assert_eq!(cached(&conn, &funding), 3_000_000);
    let after = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    assert_eq!(after[0].status, OccurrenceStatus::Pending);
    assert!(after[0].payment_tx_id.is_none());
    assert!(after[0].interest_tx_id.is_none());
    assert_eq!(after[0].planned_payment_cents, 88_849);
    assert_eq!(after[0].planned_principal_cents, 78_849);
    assert_eq!(after[0].planned_interest_cents, 10_000);
    assert_eq!(
        get_loan(&conn, &loan_id).expect("贷款可读").status,
        LoanStatus::Active
    );
}

#[test]
fn 撤销_结清后撤销_贷款退回进行中() {
    let conn = tauri_app_lib::test_support::open();
    seed_expense_category(&conn, "cat-interest", "expense");
    let funding = make_account(&conn, "工资卡", AccountType::Bank, "CNY", 2_000_000);
    let input = CreateLoanInput {
        name: "一期贷款".to_string(),
        repayment_method: RepaymentMethod::EqualPayment,
        annual_rate_bps: 1200,
        total_periods: 1,
        repayment_day: 10,
        first_repayment_date: "2025-02-10".to_string(),
        interest_category_id: "cat-interest".to_string(),
        default_payment_account_id: funding.clone(),
        mode: CreateLoanMode::NewDebtMidStream {
            debt_account_name: "一期债务".to_string(),
            currency_code: "CNY".to_string(),
            remaining_principal_cents: 100_000,
        },
    };
    let created = create_loan(&conn, input, &mut notify()).expect("一期建档成功");
    let occ_id = list_occurrences(&conn, &created.loan_id).expect("期次可读")[0]
        .id
        .clone();
    pay_occurrence(&conn, &occ_id, PayOccurrenceInput::default(), &mut notify()).expect("还款成功");
    assert_eq!(cached(&conn, &created.debt_account_id), 0);
    assert_eq!(
        get_loan(&conn, &created.loan_id).expect("贷款可读").status,
        LoanStatus::PaidOff
    );
    cancel_paid_occurrence(&conn, &occ_id, &mut notify()).expect("撤销成功");
    assert_eq!(
        get_loan(&conn, &created.loan_id).expect("贷款可读").status,
        LoanStatus::Active
    );
    assert_eq!(cached(&conn, &created.debt_account_id), -100_000);
}

#[test]
fn 撤销_单腿被用户先删_撤销仍成功() {
    let (conn, loan_id, debt_id, funding) = setup_c_loan();
    let occs = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    let paid = pay_occurrence(
        &conn,
        &occs[0].id,
        PayOccurrenceInput::default(),
        &mut notify(),
    )
    .expect("首期还款成功");
    conn.execute(
        "UPDATE transactions SET is_deleted=1, version=version+1 WHERE id=?1",
        params![paid.payment_tx_id],
    )
    .expect("模拟用户删腿成功");
    ledger_accounts::balance::refresh_account_balances(&conn, &[&funding, &debt_id])
        .expect("模拟用户删腿后余额刷新成功");
    cancel_paid_occurrence(&conn, &occs[0].id, &mut notify()).expect("容忍已删腿的撤销成功");
    assert_eq!(cached(&conn, &debt_id), -1_000_000);
    assert_eq!(cached(&conn, &funding), 3_000_000);
    let after = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    assert_eq!(after[0].status, OccurrenceStatus::Pending);
}

#[test]
fn 软删贷款_未还期次删除且历史流水保留贷款引用() {
    let (conn, loan_id, _debt_id, _funding) = setup_c_loan();
    let occs = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    pay_occurrence(
        &conn,
        &occs[0].id,
        PayOccurrenceInput::default(),
        &mut notify(),
    )
    .expect("还款成功");
    delete_loan(&conn, &loan_id, &mut notify()).expect("软删成功");
    let err = get_loan(&conn, &loan_id).expect_err("软删贷款不可读");
    assert_eq!(error_code(&err), "loan.not-found");
    let remaining: Vec<LoanOccurrence> = list_occurrences(&conn, &loan_id).expect("历史期次可读");
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].status, OccurrenceStatus::Paid);
    let preserved: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM transactions WHERE loan_id=?1 AND is_deleted=0",
            params![loan_id],
            |r| r.get(0),
        )
        .expect("历史流水计数可读");
    assert_eq!(preserved, 3);
}

#[test]
fn 变更默认扣款账户_仅未来期次生效且币种守卫同码() {
    let (conn, loan_id, _debt_id, old_funding) = setup_c_loan();
    let new_funding = make_account(&conn, "新工资卡", AccountType::Bank, "CNY", 500_000);
    change_default_payment_account(&conn, &loan_id, &new_funding, &mut notify())
        .expect("变更扣款账户成功");
    let occs = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    let result = pay_occurrence(
        &conn,
        &occs[0].id,
        PayOccurrenceInput::default(),
        &mut notify(),
    )
    .expect("变更后还款成功");
    let (_, from, _, _, _, _) = tx_row(&conn, &result.payment_tx_id);
    assert_eq!(from.as_deref(), Some(new_funding.as_str()));
    assert_eq!(cached(&conn, &old_funding), 3_000_000);
    let usd = make_account(&conn, "美元卡", AccountType::Bank, "USD", 500_000);
    let err = change_default_payment_account(&conn, &loan_id, &usd, &mut notify())
        .expect_err("跨币种变更必须被拒绝");
    assert_eq!(error_code(&err), "loan.payment-account-currency-mismatch");
}

use crate::reconcile::{
    ReconcileAnomalyCode, ReconcileLeg, RepairDriftMode, detect_reconciliation,
    repair_amount_drift, repair_missing_leg, source_display_by_transaction_ids,
};
use ledger_transaction::TransactionSourceKind;
use ledger_transaction::TransactionSourceStatus;
use ledger_transaction::write::protocol::update_transaction;

fn paid_first_occurrence() -> (Connection, String, String, String, String, String) {
    let (conn, loan_id, debt_id, funding) = setup_c_loan();
    let occs = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    let paid = pay_occurrence(
        &conn,
        &occs[0].id,
        PayOccurrenceInput::default(),
        &mut notify(),
    )
    .expect("首期还款成功");
    (
        conn,
        loan_id,
        debt_id,
        funding,
        occs[0].id.clone(),
        paid.interest_tx_id.expect("利息腿必须存在"),
    )
}

fn anomalies_of(
    conn: &Connection,
    loan_id: &str,
    occurrence_id: &str,
) -> Vec<ReconcileAnomalyCode> {
    let result = detect_reconciliation(conn, loan_id).expect("对账探测成功");
    result
        .anomalous_occurrences
        .iter()
        .find(|row| row.entity_id == occurrence_id)
        .map(|row| row.anomalies.clone())
        .unwrap_or_default()
}

fn edit_leg_amount(conn: &Connection, tx_id: &str, new_amount: i64, loan_id: &str) {
    let tx = ledger_transaction::get_transaction(conn, tx_id).expect("流水必须可读");
    update_transaction(
        conn,
        tx_id,
        ledger_transaction::TransactionInput {
            kind: tx.kind,
            amount_cents: new_amount,
            currency_code: tx.currency_code.clone(),
            account_id: tx.account_id.clone(),
            to_account_id: tx.to_account_id.clone(),
            funding_account_id: tx.funding_account_id.clone(),
            funding: Vec::new(),
            purchases: Vec::new(),
            category_id: tx.category_id.clone(),
            merchant_id: tx.merchant_id.clone(),
            merchant_name: None,
            policy_id: None,
            loan_id: Some(loan_id.to_string()),
            refund_of_transaction_id: None,
            source_order_no: tx.source_order_no.clone(),
            note: Some("交易页改金额".to_string()),
            date: tx.date.clone(),
            instrument_id: None,
            quantity: None,
            price_cents: None,
            fee_cents: None,
            to_instrument_id: None,
            to_quantity: None,
            out_amount_cents: None,
            in_amount_cents: None,
            origin: None,
            fx_rate: None,
            idempotency_key: None,
        },
    )
    .expect("交易页改单腿金额不被阻止");
}

#[test]
fn 来源列反查_放款月供利息用途标签与软删贷款不可点击态() {
    let (conn, loan_id, _debt, _funding, occ_id, interest_tx) = paid_first_occurrence();
    let occs = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    let payment_tx = occs[0].payment_tx_id.clone().expect("月供腿必须存在");
    let disburse_tx: String = conn
        .query_row(
            "SELECT id FROM transactions WHERE loan_id=?1 AND kind='transfer' \
             AND account_id=?2 AND is_deleted=0",
            params![loan_id, _debt],
            |r| r.get(0),
        )
        .expect("放款流水必须存在");

    let by_tx = source_display_by_transaction_ids(
        &conn,
        &[disburse_tx.clone(), payment_tx.clone(), interest_tx.clone()],
    )
    .expect("来源反查成功");
    assert_eq!(by_tx.len(), 3);
    for (tx_id, purpose) in [
        (disburse_tx.as_str(), "放款"),
        (payment_tx.as_str(), "月供"),
        (interest_tx.as_str(), "利息"),
    ] {
        let source = &by_tx[tx_id];
        assert_eq!(source.kind, TransactionSourceKind::Loan);
        assert_eq!(source.entity_id, loan_id);
        assert_eq!(source.display_name, format!("住房贷款 · {purpose}"));
        assert_eq!(source.status, None);
    }

    conn.execute(
        "INSERT INTO loan_prepayments \
         (id,loan_id,prepayment_date,kind,principal_cents,accrued_interest_cents,fee_cents,\
         strategy,payment_tx_id,interest_tx_id,fee_tx_id,is_deleted,version,device_id,\
         created_at,updated_at) \
         VALUES ('prepay-fee-probe',?1,'2025-02-01','partial',0,0,800,'shorten_term',\
         NULL,NULL,?2,0,1,'test-device','2025-02-01T00:00:00Z','2025-02-01T00:00:00Z')",
        params![loan_id, disburse_tx],
    )
    .expect("提前还款事件行写入成功");
    let by_tx = source_display_by_transaction_ids(&conn, std::slice::from_ref(&disburse_tx))
        .expect("来源反查成功");
    assert_eq!(by_tx[&disburse_tx].display_name, "住房贷款 · 违约金");

    delete_loan(&conn, &loan_id, &mut notify()).expect("软删贷款成功");
    let by_tx =
        source_display_by_transaction_ids(&conn, &[payment_tx.clone(), interest_tx.clone()])
            .expect("来源反查成功");
    assert_eq!(
        by_tx[&payment_tx].status,
        Some(TransactionSourceStatus::Deleted)
    );
    assert_eq!(
        by_tx[&interest_tx].status,
        Some(TransactionSourceStatus::Deleted)
    );
    assert!(by_tx[&payment_tx].display_name.starts_with("住房贷款"));
    let _ = occ_id;
}

#[test]
fn 对账_删利息单腿_报缺利息月供完好复活补齐后清零() {
    let (conn, loan_id, _debt, _funding, occ_id, interest_tx) = paid_first_occurrence();
    let occs = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    let payment_tx = occs[0].payment_tx_id.clone().expect("月供腿必须存在");

    conn.execute(
        "UPDATE transactions SET is_deleted=1 WHERE id=?1",
        params![interest_tx],
    )
    .unwrap();

    let anomalies = anomalies_of(&conn, &loan_id, &occ_id);
    assert_eq!(anomalies, vec![ReconcileAnomalyCode::MissingInterest]);
    let tx = ledger_transaction::get_transaction(&conn, &payment_tx).expect("月供腿完好保留");
    assert_eq!(tx.amount_cents, 88_849);
    assert!(get_loan(&conn, &loan_id).is_ok());

    let repaired = repair_missing_leg(&conn, &occ_id, ReconcileLeg::Interest, &mut notify())
        .expect("补齐利息腿成功");
    assert!(repaired.resurrected);
    assert_eq!(repaired.leg_tx_id, interest_tx);
    assert!(anomalies_of(&conn, &loan_id, &occ_id).is_empty());
    let result = detect_reconciliation(&conn, &loan_id).expect("对账探测成功");
    assert!(!result.balance_deviates);
    assert_eq!(result.debt_balance_cents, -921_151);
}

#[test]
fn 对账_删月供单腿_报缺月供利息完好补齐后清零() {
    let (conn, loan_id, _debt, _funding, occ_id, interest_tx) = paid_first_occurrence();
    let occs = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    let payment_tx = occs[0].payment_tx_id.clone().expect("月供腿必须存在");

    conn.execute(
        "UPDATE transactions SET is_deleted=1 WHERE id=?1",
        params![payment_tx],
    )
    .unwrap();

    let anomalies = anomalies_of(&conn, &loan_id, &occ_id);
    assert_eq!(anomalies, vec![ReconcileAnomalyCode::MissingTransfer]);
    let tx = ledger_transaction::get_transaction(&conn, &interest_tx).expect("利息腿完好保留");
    assert_eq!(tx.amount_cents, 10_000);

    let repaired = repair_missing_leg(&conn, &occ_id, ReconcileLeg::Payment, &mut notify())
        .expect("补齐月供腿成功");
    assert!(repaired.resurrected);
    assert_eq!(repaired.leg_tx_id, payment_tx);
    assert!(anomalies_of(&conn, &loan_id, &occ_id).is_empty());
    let result = detect_reconciliation(&conn, &loan_id).expect("对账探测成功");
    assert!(!result.balance_deviates);
}

#[test]
fn 对账_腿行物理缺失_新写补腿并回指期次() {
    let (conn, loan_id, _debt, _funding, occ_id, _interest_tx) = paid_first_occurrence();
    let occs = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    let payment_tx = occs[0].payment_tx_id.clone().expect("月供腿必须存在");

    conn.execute(
        "UPDATE loan_occurrences SET payment_tx_id=NULL WHERE id=?1",
        params![occ_id],
    )
    .unwrap();
    conn.execute("DELETE FROM transactions WHERE id=?1", params![payment_tx])
        .unwrap();

    assert_eq!(
        anomalies_of(&conn, &loan_id, &occ_id),
        vec![ReconcileAnomalyCode::MissingTransfer]
    );
    let repaired = repair_missing_leg(&conn, &occ_id, ReconcileLeg::Payment, &mut notify())
        .expect("新写补腿成功");
    assert!(!repaired.resurrected);
    assert_ne!(repaired.leg_tx_id, payment_tx);
    let tx = ledger_transaction::get_transaction(&conn, &repaired.leg_tx_id).expect("新腿可读");
    assert_eq!(tx.amount_cents, 88_849);
    assert_eq!(tx.loan_id.as_deref(), Some(loan_id.as_str()));
    let occs = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    assert_eq!(
        occs[0].payment_tx_id.as_deref(),
        Some(repaired.leg_tx_id.as_str())
    );
    assert!(anomalies_of(&conn, &loan_id, &occ_id).is_empty());
}

#[test]
fn 对账_改单腿金额_报偏离按实扣重算清零且后续计划重算() {
    let (conn, loan_id, _debt, _funding, occ_id, _interest_tx) = paid_first_occurrence();
    let occs = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    let payment_tx = occs[0].payment_tx_id.clone().expect("月供腿必须存在");

    edit_leg_amount(&conn, &payment_tx, 89_349, &loan_id);

    assert_eq!(
        anomalies_of(&conn, &loan_id, &occ_id),
        vec![ReconcileAnomalyCode::AmountDrift]
    );
    repair_amount_drift(
        &conn,
        &occ_id,
        RepairDriftMode::RecalcFromActuals,
        &mut notify(),
    )
    .expect("按实扣重算成功");

    assert!(anomalies_of(&conn, &loan_id, &occ_id).is_empty());
    let occs = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    assert_eq!(occs[0].actual_payment_cents, Some(89_349));
    assert_eq!(occs[0].actual_interest_cents, Some(10_000));
    let result = detect_reconciliation(&conn, &loan_id).expect("对账探测成功");
    assert!(!result.balance_deviates);
    assert_eq!(result.debt_balance_cents, -920_651);
    assert_eq!(result.pending_principal_cents, 920_651);
}

#[test]
fn 对账_改单腿金额_恢复计划值清零且余额正确() {
    let (conn, loan_id, _debt, _funding, occ_id, interest_tx) = paid_first_occurrence();
    let occs = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    let payment_tx = occs[0].payment_tx_id.clone().expect("月供腿必须存在");

    edit_leg_amount(&conn, &interest_tx, 11_000, &loan_id);
    assert_eq!(
        anomalies_of(&conn, &loan_id, &occ_id),
        vec![ReconcileAnomalyCode::AmountDrift]
    );

    repair_amount_drift(
        &conn,
        &occ_id,
        RepairDriftMode::RestorePlanned,
        &mut notify(),
    )
    .expect("恢复计划值成功");

    assert!(anomalies_of(&conn, &loan_id, &occ_id).is_empty());
    assert_eq!(tx_row(&conn, &interest_tx).5, 1);
    let occs = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    let new_interest_tx = occs[0].interest_tx_id.clone().expect("新利息腿必须回指");
    assert_ne!(new_interest_tx, interest_tx);
    let tx = ledger_transaction::get_transaction(&conn, &new_interest_tx).expect("新利息腿可读");
    assert_eq!(tx.amount_cents, 10_000);
    let result = detect_reconciliation(&conn, &loan_id).expect("对账探测成功");
    assert!(!result.balance_deviates);
    assert_eq!(result.debt_balance_cents, -921_151);
    let _ = payment_tx;
}

#[test]
fn 对账_合法微调实扣_不报金额偏离() {
    let (conn, loan_id, debt_id, _funding) = setup_c_loan();
    let occs = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    let paid = pay_occurrence(
        &conn,
        &occs[0].id,
        PayOccurrenceInput {
            actual_payment_cents: Some(89_349),
            actual_interest_cents: Some(10_500),
            date: None,
        },
        &mut notify(),
    )
    .expect("微调实扣还款成功");
    assert_eq!(paid.payment_cents, 89_349);
    assert_eq!(paid.interest_cents, 10_500);

    let occs = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    assert_eq!(occs[0].actual_payment_cents, Some(89_349));
    assert_eq!(occs[0].actual_interest_cents, Some(10_500));
    assert!(anomalies_of(&conn, &loan_id, &occs[0].id).is_empty());
    let result = detect_reconciliation(&conn, &loan_id).expect("对账探测成功");
    assert!(!result.balance_deviates);
    assert_eq!(cached(&conn, &debt_id), -921_151);
}

#[test]
fn 来源列接线_移除贷款来源分支则变红_列表读路径反查月供() {
    let (conn, loan_id, _debt, _funding, _occ_id, interest_tx) = paid_first_occurrence();
    let occs = list_occurrences(&conn, &loan_id).expect("期次列表可读");
    let payment_tx = occs[0].payment_tx_id.clone().expect("月供腿必须存在");

    let result = ledger_transaction::list_transactions_internal(
        &conn,
        &ledger_transaction::TransactionListFilter::default(),
    )
    .expect("交易列表可读");
    let payment_row = result
        .items
        .iter()
        .find(|row| row.id == payment_tx)
        .expect("月供流水必须在列表中");
    let source = payment_row
        .source
        .as_ref()
        .expect("贷款来源分支必须为列表行填充来源（移除 read/source.rs 贷款段即红）");
    assert_eq!(source.kind, TransactionSourceKind::Loan);
    assert_eq!(source.entity_id, loan_id);
    assert_eq!(source.display_name, "住房贷款 · 月供");

    let interest_row = result
        .items
        .iter()
        .find(|row| row.id == interest_tx)
        .expect("利息流水必须在列表中");
    assert_eq!(
        interest_row
            .source
            .as_ref()
            .expect("利息来源必须存在")
            .display_name,
        "住房贷款 · 利息"
    );
}
