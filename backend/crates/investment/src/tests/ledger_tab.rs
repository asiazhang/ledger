use ledger_transaction::TransactionInput;
use ledger_transaction::amount::TransactionKind;
use ledger_transaction::{create_transaction_internal, delete_transaction_internal};
use rusqlite::params;

use super::super::*;
use super::common::*;
use ledger_test_support::snapshot_probe::{self, InjectionOutcome};
use ledger_test_support::{FIXED_NOW, ScratchDir, seed_account, seed_instrument};

fn seed_five_kinds(conn: &rusqlite::Connection) -> Vec<String> {
    seed_account(conn, "acc-it", "投资户", "investment", "CNY", 0);
    seed_account(conn, "acc-bank", "银行卡", "bank", "CNY", 0);
    seed_instrument(conn, "inst-a", "AAPL", "苹果", "CNY", "unknown");
    seed_instrument(conn, "inst-b", "MSFT", "微软", "CNY", "unknown");
    let buy =
        create_transaction_internal(conn, make_buy_input("acc-it", "inst-a", 10.0, 100_000, 100))
            .unwrap()
            .id;
    let sell =
        create_transaction_internal(conn, make_sell_input("acc-it", "inst-a", 5.0, 100_000, 50))
            .unwrap()
            .id;
    let convert = create_transaction_internal(
        conn,
        make_convert_input("acc-it", "inst-a", "inst-b", 2.0, 1.0, 2_100, 2_000, 0),
    )
    .unwrap()
    .id;
    let split = create_transaction_internal(conn, make_split_input("acc-it", "inst-a", 2.0))
        .unwrap()
        .id;
    let mut dividend_input = make_dividend_input("acc-bank", "inst-a", 300, "CNY");
    dividend_input.note = Some("年中分红".into());
    let dividend = create_transaction_internal(conn, dividend_input)
        .unwrap()
        .id;
    create_transaction_internal(
        conn,
        TransactionInput {
            kind: TransactionKind::Expense,
            amount_cents: 100,
            currency_code: "CNY".into(),
            account_id: Some("acc-bank".into()),
            ..plain_expense_input()
        },
    )
    .unwrap();
    vec![buy, sell, convert, split, dividend]
}

fn plain_expense_input() -> TransactionInput {
    TransactionInput {
        merchant_name: None,
        policy_id: None,
        loan_id: None,
        kind: TransactionKind::Expense,
        amount_cents: 0,
        currency_code: "CNY".into(),
        account_id: Some(String::new()),
        funding: Vec::new(),
        to_account_id: None,
        funding_account_id: None,
        category_id: None,
        merchant_id: None,
        refund_of_transaction_id: None,
        source_order_no: None,
        note: None,
        date: "2026-03-01".into(),
        instrument_id: None,
        quantity: None,
        price_cents: None,
        fee_cents: None,
        to_instrument_id: None,
        to_quantity: None,
        out_amount_cents: None,
        in_amount_cents: None,
        idempotency_key: None,
        origin: None,
        fx_rate: None,
        purchases: Vec::new(),
    }
}

#[test]
fn projection_covers_all_five_kinds_with_fields() {
    let conn = super::common::open();
    let ids = seed_five_kinds(&conn);

    let result =
        list_investment_transactions(&conn, &InvestmentTransactionListFilter::default()).unwrap();
    assert_eq!(
        result.total, 5,
        "行集闭包在五种投资 kind 内（expense 不入集）"
    );
    assert_eq!(result.items.len(), 5);

    let buy = result
        .items
        .iter()
        .find(|r| r.kind == TransactionKind::Buy)
        .expect("买入行应在场");
    assert_eq!(buy.id, ids[0]);
    assert_eq!(buy.date, "2026-01-10");
    assert_eq!(buy.account_id, "acc-it", "投资账户端");
    assert_eq!(buy.funding_account_id, None, "未带出资账户");
    assert_eq!(buy.instrument_id, "inst-a");
    assert_eq!(buy.symbol, "AAPL");
    assert_eq!(buy.instrument_name.as_deref(), Some("苹果"));
    assert_eq!(buy.instrument_type, "stock");
    let trade = buy.trade.as_ref().expect("buy 行应有买卖载荷");
    assert_eq!(trade.quantity, 10.0);
    assert_eq!(trade.price_cents, 100_000, "单价存万分之一元");
    assert_eq!(trade.fee_cents, 100);
    assert!(buy.convert.is_none() && buy.split.is_none());
    assert_eq!(buy.currency_code, "CNY", "记录币种 = 账户币种");
    assert_eq!(
        buy.amount_native_cents, buy.amount_cents,
        "同币种行本位币金额与行金额锚点一致"
    );
    assert_eq!(buy.note, None);

    let sell = result
        .items
        .iter()
        .find(|r| r.kind == TransactionKind::Sell)
        .expect("卖出行应在场");
    let trade = sell.trade.as_ref().expect("sell 行应有买卖载荷");
    assert_eq!(trade.quantity, 5.0);
    assert_eq!(trade.price_cents, 100_000);
    assert_eq!(trade.fee_cents, 50);
    assert!(sell.convert.is_none() && sell.split.is_none());

    let convert = result
        .items
        .iter()
        .find(|r| r.kind == TransactionKind::Convert)
        .expect("转换行应在场");
    assert_eq!(
        convert.instrument_id, "inst-a",
        "公共标的地 = 转出腿（A → B 的 A）"
    );
    let leg = convert.convert.as_ref().expect("convert 行应有转换载荷");
    assert_eq!(leg.quantity, 2.0, "转出份额（转出腿标的即行公共标的地）");
    assert_eq!(leg.to_instrument_id, "inst-b");
    assert_eq!(leg.to_symbol, "MSFT");
    assert_eq!(leg.to_quantity, 1.0);
    assert_eq!(leg.out_amount_cents, 2_100, "转出金额（确认单口径）");
    assert_eq!(leg.in_amount_cents, 2_000, "转入金额（确认单口径）");
    assert!(
        convert.amount_cents != leg.out_amount_cents,
        "行金额锚点是结转成本，列表展示金额读本载荷（见 TransactionConvert 行金额锚点）"
    );
    assert!(convert.trade.is_none() && convert.split.is_none());

    let split_row = result
        .items
        .iter()
        .find(|r| r.kind == TransactionKind::Split)
        .expect("份额调整行应在场");
    let leg = split_row.split.as_ref().expect("split 行应有 Δ 载荷");
    assert_eq!(leg.delta_quantity, 2.0, "带符号份额增量 Δ 原样投影");
    assert!(split_row.trade.is_none() && split_row.convert.is_none());

    let dividend = result
        .items
        .iter()
        .find(|r| r.kind == TransactionKind::Dividend)
        .expect("分红行应在场");
    assert_eq!(dividend.amount_cents, 300, "现金腿金额");
    assert_eq!(
        dividend.account_id, "acc-bank",
        "到账账户即分红行的账户端（任意在用账户）"
    );
    assert_eq!(dividend.instrument_id, "inst-a", "分红归属标的不缺席");
    assert!(
        dividend.trade.is_none() && dividend.convert.is_none() && dividend.split.is_none(),
        "dividend 无 kind 专属载荷（现金腿与到账账户在公共字段）"
    );
    assert_eq!(dividend.note.as_deref(), Some("年中分红"), "备注原样投影");
    assert_eq!(dividend.currency_code, "CNY");
    assert_eq!(dividend.amount_native_cents, 300);
}

#[test]
fn account_filter_hits_funding_and_arrival_ends() {
    let conn = super::common::open();
    seed_account(&conn, "acc-f1", "券商户", "investment", "CNY", 0);
    seed_account(&conn, "acc-fund", "出资卡", "bank", "CNY", 50_000);
    seed_instrument(&conn, "inst-f", "TSLA", "特斯拉", "CNY", "unknown");

    create_transaction_internal(
        &conn,
        TransactionInput {
            funding_account_id: Some("acc-fund".into()),
            ..make_buy_input("acc-f1", "inst-f", 3.0, 200_000, 0)
        },
    )
    .unwrap();
    create_transaction_internal(&conn, make_dividend_input("acc-fund", "inst-f", 500, "CNY"))
        .unwrap();

    let f = |account_id: &str| InvestmentTransactionListFilter {
        account_id: Some(account_id.into()),
        ..Default::default()
    };
    let by_funding = list_investment_transactions(&conn, &f("acc-fund")).unwrap();
    assert_eq!(
        by_funding.total, 2,
        "出资端（buy）∪ 到账端（dividend）双命中"
    );
    assert_eq!(by_funding.items.len(), 2);

    let by_investment = list_investment_transactions(&conn, &f("acc-f1")).unwrap();
    assert_eq!(by_investment.total, 1, "投资账户端命中 buy 行");
    assert_eq!(by_investment.items[0].kind, TransactionKind::Buy);
}

#[test]
fn instrument_filter_matches_convert_both_legs() {
    let conn = super::common::open();
    seed_account(&conn, "acc-inst", "投资户", "investment", "CNY", 0);
    seed_instrument(&conn, "inst-a", "AAPL", "苹果", "CNY", "unknown");
    seed_instrument(&conn, "inst-b", "MSFT", "微软", "CNY", "unknown");
    seed_instrument(&conn, "inst-c", "ORCL", "甲骨文", "CNY", "unknown");
    create_transaction_internal(
        &conn,
        make_buy_input("acc-inst", "inst-a", 10.0, 100_000, 0),
    )
    .unwrap();
    create_transaction_internal(
        &conn,
        make_convert_input("acc-inst", "inst-a", "inst-b", 4.0, 3.0, 4_000, 3_800, 0),
    )
    .unwrap();
    create_transaction_internal(&conn, make_buy_input("acc-inst", "inst-c", 1.0, 100_000, 0))
        .unwrap();

    let f = |instrument_id: &str| InvestmentTransactionListFilter {
        instrument_id: Some(instrument_id.into()),
        ..Default::default()
    };
    assert_eq!(
        list_investment_transactions(&conn, &f("inst-a"))
            .unwrap()
            .total,
        2,
        "转出腿命中（buy + convert）"
    );
    assert_eq!(
        list_investment_transactions(&conn, &f("inst-b"))
            .unwrap()
            .total,
        1,
        "convert 转入腿命中即算"
    );
    assert_eq!(
        list_investment_transactions(&conn, &f("inst-c"))
            .unwrap()
            .total,
        1
    );
    seed_instrument(&conn, "inst-d", "NVDA", "英伟达", "CNY", "unknown");
    let empty = list_investment_transactions(&conn, &f("inst-d")).unwrap();
    assert_eq!(empty.total, 0);
    assert!(empty.items.is_empty());
}

#[test]
fn kind_subset_filter_and_empty_means_unfiltered() {
    let conn = super::common::open();
    seed_five_kinds(&conn);

    let f = |kinds: &[TransactionKind]| InvestmentTransactionListFilter {
        kinds: Some(kinds.to_vec()),
        ..Default::default()
    };
    let only_buy = list_investment_transactions(&conn, &f(&[TransactionKind::Buy])).unwrap();
    assert_eq!(only_buy.total, 1);
    assert_eq!(only_buy.items[0].kind, TransactionKind::Buy);

    let buy_and_dividend = list_investment_transactions(
        &conn,
        &f(&[TransactionKind::Buy, TransactionKind::Dividend]),
    )
    .unwrap();
    assert_eq!(buy_and_dividend.total, 2, "维度内取或");

    let all = list_investment_transactions(&conn, &f(&[])).unwrap();
    assert_eq!(all.total, 5, "空集合视为未携带（不过滤）");

    let generic = list_investment_transactions(&conn, &f(&[TransactionKind::Expense])).unwrap();
    assert_eq!(
        generic.total, 0,
        "行集闭包在五种投资 kind 内，通用 kind 恒空集"
    );
}

#[test]
fn date_range_filter_is_bounded_both_ends() {
    let conn = super::common::open();
    seed_five_kinds(&conn);

    let f = |from: Option<&str>, to: Option<&str>| InvestmentTransactionListFilter {
        from: from.map(str::to_string),
        to: to.map(str::to_string),
        ..Default::default()
    };
    let february = list_investment_transactions(&conn, &f(Some("2026-02-01"), None)).unwrap();
    assert_eq!(february.total, 3, "convert/split/dividend 落在 2 月");
    let january = list_investment_transactions(&conn, &f(None, Some("2026-01-20"))).unwrap();
    assert_eq!(january.total, 2, "buy/sell 落在 1 月（to 含边界日）");
    let mid =
        list_investment_transactions(&conn, &f(Some("2026-01-20"), Some("2026-02-01"))).unwrap();
    assert_eq!(
        mid.total, 3,
        "双端有界：sell + convert + split（均含边界日）"
    );
}

#[test]
fn sort_desc_and_offset_pagination_cover_all_without_overlap() {
    let conn = super::common::open();
    let ids = seed_five_kinds(&conn);
    conn.execute(
        "UPDATE transactions SET created_at = ?1 WHERE id IN (?2, ?3)",
        params![FIXED_NOW, &ids[2], &ids[3]],
    )
    .unwrap();

    let result = list_investment_transactions(
        &conn,
        &InvestmentTransactionListFilter {
            page_size: Some(2),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(result.total, 5, "total 恒为满足条件的总数，与页无关");
    assert_eq!(result.items.len(), 2);
    assert_eq!(result.items[0].kind, TransactionKind::Dividend);
    assert_eq!(
        result.items[1].id, ids[3],
        "同日同秒行按 id 倒序：split 后建在前，翻页不漂移"
    );

    let page2 = list_investment_transactions(
        &conn,
        &InvestmentTransactionListFilter {
            page: Some(2),
            page_size: Some(2),
            ..Default::default()
        },
    )
    .unwrap();
    let page3 = list_investment_transactions(
        &conn,
        &InvestmentTransactionListFilter {
            page: Some(3),
            page_size: Some(2),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(page2.items.len(), 2);
    assert_eq!(page3.items.len(), 1, "末页返回余数行");

    let mut page_ids: Vec<String> = result
        .items
        .iter()
        .chain(&page2.items)
        .chain(&page3.items)
        .map(|r| r.id.clone())
        .collect();
    page_ids.sort();
    let mut expected = ids;
    expected.sort();
    assert_eq!(page_ids, expected, "三页并集应恰为全部五行");

    let beyond = list_investment_transactions(
        &conn,
        &InvestmentTransactionListFilter {
            page: Some(99),
            page_size: Some(2),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(beyond.items.len(), 0);
    assert_eq!(beyond.total, 5);
}

#[test]
fn soft_deleted_rows_are_excluded() {
    let conn = super::common::open();
    seed_account(&conn, "acc-del", "投资户", "investment", "CNY", 0);
    seed_instrument(&conn, "inst-del", "DELL", "戴尔", "CNY", "unknown");
    let buy_id = create_transaction_internal(
        &conn,
        make_buy_input("acc-del", "inst-del", 1.0, 100_000, 0),
    )
    .unwrap()
    .id;

    let before =
        list_investment_transactions(&conn, &InvestmentTransactionListFilter::default()).unwrap();
    assert_eq!(before.total, 1);

    delete_transaction_internal(&conn, &buy_id).unwrap();
    let after =
        list_investment_transactions(&conn, &InvestmentTransactionListFilter::default()).unwrap();
    assert_eq!(after.total, 0, "软删行排除");
    assert!(after.items.is_empty());
}

#[test]
fn broken_payload_invariant_row_is_rejected_not_silently_defaulted() {
    let conn = super::common::open();
    seed_account(&conn, "acc-brk", "投资户", "investment", "CNY", 0);
    seed_instrument(&conn, "inst-brk", "AAPL", "苹果", "CNY", "unknown");
    let buy_id = create_transaction_internal(
        &conn,
        make_buy_input("acc-brk", "inst-brk", 1.0, 100_000, 0),
    )
    .unwrap()
    .id;
    conn.execute(
        "UPDATE security_transactions SET price_cents = NULL WHERE transaction_id = ?1",
        params![&buy_id],
    )
    .unwrap();

    let err = list_investment_transactions(&conn, &InvestmentTransactionListFilter::default())
        .expect_err("载荷列 NULL 是不变量破坏，应报错而非回退零值");
    let message = err.to_string();
    assert!(
        message.contains("buy") && message.contains("price_cents"),
        "错误消息应带 kind 与字段名定位，实际 {message}"
    );
}

#[test]
fn page_and_total_share_one_snapshot() {
    let dir = ScratchDir::new("investment-ledger-tab-read-snapshot");
    let mut conn = open_file(dir.path());
    seed_account(&conn, "acc-snap", "投资户", "investment", "CNY", 0);
    seed_instrument(&conn, "inst-snap", "AAPL", "苹果", "CNY", "unknown");
    create_transaction_internal(
        &conn,
        make_buy_input("acc-snap", "inst-snap", 1.0, 100_000, 0),
    )
    .unwrap();

    snapshot_probe::arm(
        &mut conn,
        dir.path(),
        "SELECT t.id, t.kind",
        &["UPDATE transactions SET is_deleted=1 WHERE kind='buy'"],
    );
    let result = list_investment_transactions(
        &conn,
        &InvestmentTransactionListFilter {
            page_size: Some(10),
            ..Default::default()
        },
    )
    .unwrap();

    let outcome = snapshot_probe::outcome();
    assert!(
        outcome != InjectionOutcome::NotFired,
        "探针未命中 items 语句（marker 漂移或未臂装），断言失去意义：{outcome:?}"
    );
    assert_eq!(
        result.items.len() as i64,
        result.total,
        "页与总数必须同快照（COUNT 与 items 之间注入写不得造成错位）"
    );
    assert_eq!(
        result.total, 1,
        "注入写应整体落在快照之外（否则口径断言空转）"
    );
}

#[test]
fn list_investment_transactions_supports_sort_by_columns() {
    let conn = open();
    seed_account(&conn, "acc-s", "投资户", "investment", "CNY", 0);
    seed_instrument(&conn, "inst-s", "AAPL", "苹果", "CNY", "nasdaq");

    let mut buy_small = make_buy_input("acc-s", "inst-s", 1.0, 100_000, 100);
    buy_small.currency_code = "CNY".into();
    buy_small.date = "2026-01-05".into();
    let id_small = create_transaction_internal(&conn, buy_small).unwrap().id;

    let mut buy_big = make_buy_input("acc-s", "inst-s", 5.0, 300_000, 500);
    buy_big.currency_code = "CNY".into();
    buy_big.date = "2026-01-10".into();
    let id_big = create_transaction_internal(&conn, buy_big).unwrap().id;

    let mut div = make_dividend_input("acc-s", "inst-s", 500, "CNY");
    div.date = "2026-01-15".into();
    let id_div = create_transaction_internal(&conn, div).unwrap().id;

    let ids_of = |sort_by, sort_dir| -> Vec<String> {
        list_investment_transactions(
            &conn,
            &InvestmentTransactionListFilter {
                sort_by,
                sort_dir,
                ..Default::default()
            },
        )
        .unwrap()
        .items
        .into_iter()
        .map(|r| r.id)
        .collect()
    };

    assert_eq!(
        ids_of(None, None),
        vec![id_div.clone(), id_big.clone(), id_small.clone()]
    );
    assert_eq!(
        ids_of(
            Some(crate::InvestmentTransactionSortBy::Date),
            Some(ledger_transaction::SortDirection::Asc),
        ),
        vec![id_small.clone(), id_big.clone(), id_div.clone()]
    );
    assert_eq!(
        ids_of(
            Some(crate::InvestmentTransactionSortBy::Amount),
            Some(ledger_transaction::SortDirection::Desc),
        ),
        vec![id_big.clone(), id_small.clone(), id_div.clone()]
    );
    assert_eq!(
        ids_of(
            Some(crate::InvestmentTransactionSortBy::Quantity),
            Some(ledger_transaction::SortDirection::Asc),
        ),
        vec![id_small.clone(), id_big.clone(), id_div.clone()]
    );
    assert_eq!(
        ids_of(
            Some(crate::InvestmentTransactionSortBy::Price),
            Some(ledger_transaction::SortDirection::Desc),
        ),
        vec![id_big.clone(), id_small.clone(), id_div.clone()]
    );
    assert_eq!(
        ids_of(
            Some(crate::InvestmentTransactionSortBy::Fee),
            Some(ledger_transaction::SortDirection::Asc),
        ),
        vec![id_div, id_small, id_big]
    );
}
