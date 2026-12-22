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
