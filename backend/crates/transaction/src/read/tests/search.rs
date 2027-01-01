use std::collections::{BTreeSet, HashMap};

use rusqlite::Connection;

use crate::tests::common::seed_category;
use ledger_infra::error::Result;
use ledger_test_support as test_support;
use ledger_transaction::TransactionSearchResult;
use ledger_transaction::TransactionSearchSummary;
use ledger_transaction::read::search::{
    HitPush, LOAD_ORDER_HIT_IDS_SQL, Stage1Filter, TermHitPushes, TermLowered, build_stage1_query,
    load_search_dicts, search_transactions_internal,
};
use ledger_transaction::shared::search_text::{
    is_subsequence, pinyin_initials, split_terms, term_matches, term_matches_text,
};

fn search(conn: &Connection, query: &str) -> Result<TransactionSearchResult> {
    search_transactions_internal(conn, query, 1, 20, None, None, None, None)
}

fn search_paged(
    conn: &Connection,
    query: &str,
    page: usize,
    page_size: usize,
) -> Result<TransactionSearchResult> {
    search_transactions_internal(conn, query, page, page_size, None, None, None, None)
}

fn insert_merchant(conn: &Connection, id: &str, name: &str) {
    conn.execute(
        "INSERT INTO merchants (id,name,created_at,updated_at,version,device_id,is_deleted) \
         VALUES (?1,?2,?3,?3,1,'test',0)",
        rusqlite::params![id, name, test_support::FIXED_NOW],
    )
    .unwrap();
}

fn insert_txn(
    conn: &Connection,
    id: &str,
    account_id: &str,
    category_id: Option<&str>,
    note: Option<&str>,
    date: &str,
) {
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
         category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES (?1,'expense',1000,'CNY',1000,?2,NULL,?3,NULL,?4,?5,?6,?6,1,'test',0)",
        rusqlite::params![id, account_id, category_id, note, date, test_support::FIXED_NOW],
    )
    .unwrap();
}

fn insert_txn_merchant(
    conn: &Connection,
    id: &str,
    account_id: &str,
    merchant_id: Option<&str>,
    note: Option<&str>,
    date: &str,
) {
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
         category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted,merchant_id) \
         VALUES (?1,'expense',1000,'CNY',1000,?2,NULL,NULL,NULL,?3,?4,?6,?6,1,'test',0,?5)",
        rusqlite::params![id, account_id, note, date, merchant_id, test_support::FIXED_NOW],
    )
    .unwrap();
}

fn insert_txn_amount(
    conn: &Connection,
    id: &str,
    account_id: &str,
    note: Option<&str>,
    date: &str,
    amount_cents: i64,
) {
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
         category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES (?1,'expense',?2,'CNY',?2,?3,NULL,NULL,NULL,?4,?5,?6,?6,1,'test',0)",
        rusqlite::params![id, amount_cents, account_id, note, date, test_support::FIXED_NOW],
    )
    .unwrap();
}

#[test]
fn pinyin_initials_basic() {
    assert_eq!(pinyin_initials("招商银行"), "zsyh");
    assert_eq!(pinyin_initials("吃饭"), "cf");
    assert_eq!(pinyin_initials("餐饮"), "cy");
    assert_eq!(pinyin_initials("工资"), "gz");
}

#[test]
fn pinyin_initials_handles_mixed_and_ascii() {
    assert_eq!(pinyin_initials("ABC银行"), "abcyh");
    assert_eq!(pinyin_initials("无(CNY)"), "wcny");
    assert_eq!(pinyin_initials("12306"), "12306");
    assert_eq!(pinyin_initials(""), "");
    assert_eq!(pinyin_initials("---"), "");
}

#[test]
fn pinyin_initials_polyphone_bank() {
    assert_eq!(pinyin_initials("银行"), "yh");
    assert_eq!(pinyin_initials("商业银行"), "syyh");
    assert_eq!(pinyin_initials("行走"), "xz");
}

#[test]
fn pinyin_multi_matches_all_readings_without_cross_position_bleed() {
    assert!(term_matches_text("cqhg", "重庆火锅"));
    assert!(term_matches_text("zqhg", "重庆火锅"));
    assert!(term_matches_text("yyhy", "音乐会员"));
    assert!(term_matches_text("ylhy", "音乐会员"));
    assert!(term_matches_text("yh", "银行"));
    assert!(term_matches_text("yx", "银行"));
    assert!(term_matches_text("zsyh", "招商银行"));
    assert!(!term_matches_text("hx", "行"));
    assert!(!term_matches_text("xh", "行"));
}

#[test]
fn subsequence_empty_pattern_always_matches() {
    assert!(is_subsequence("", ""));
    assert!(is_subsequence("", "wkwy"));
}

#[test]
fn subsequence_empty_target_rejects_nonempty_pattern() {
    assert!(!is_subsequence("wy", ""));
}

#[test]
fn subsequence_contiguous_and_skipping() {
    assert!(is_subsequence("wy", "wy"));
    assert!(is_subsequence("wy", "wkwy"));
    assert!(is_subsequence("zsyh", "zhaoshangyinhang"));
    assert!(!is_subsequence("yw", "wkwy"));
}

#[test]
fn subsequence_repeated_chars_require_occurrences() {
    assert!(is_subsequence("wwy", "wkwy"));
    assert!(!is_subsequence("wwwy", "wkwy"));
    assert!(!is_subsequence("aa", "a"));
    assert!(is_subsequence("a", "a"));
}

#[test]
fn subsequence_case_insensitive_and_ascii() {
    assert!(is_subsequence("WY", "wkwy"));
    assert!(is_subsequence("wy", "WKWY"));
    assert!(is_subsequence("ABC", "a1b2c3"));
    assert!(is_subsequence("abc", "ABC"));
}

#[test]
fn term_matches_by_contiguous_substring() {
    assert!(term_matches_text("万科", "万科物业"));
    assert!(term_matches_text("物业费", "万科物业费"));
    assert!(term_matches_text("ABC", "abc银行"));
    assert!(!term_matches_text("科物 万", "万科物业"));
}

#[test]
fn term_matches_by_initials_subsequence() {
    assert!(term_matches_text("wy", "万科物业"));
    assert!(term_matches_text("zsyh", "招商银行"));
    assert!(term_matches_text("WY", "万科物业"));
    assert!(!term_matches_text("yw", "万科物业"));
}

#[test]
fn term_matches_mixed_term_falls_back_to_substring() {
    assert!(term_matches_text("招zsyh", "旧账招zsyh导入"));
    assert!(!term_matches_text("招zsyh", "招商银行转账"));
}

#[test]
fn term_matches_ascii_literal_preserved() {
    assert!(term_matches_text("abcyh", "ABC银行"));
    assert!(term_matches_text("ABCYH", "ABC银行"));
    assert!(term_matches_text("123", "会员123"));
}

#[test]
fn term_matches_any_field() {
    assert!(term_matches("zsyh", Some("吃饭"), "招商银行", Some("京东")));
    assert!(term_matches("cf", Some("吃饭"), "招商银行", Some("京东")));
    assert!(term_matches("xj", None, "现金", None));
    assert!(term_matches("jd", None, "现金", Some("京东")));
    assert!(!term_matches("wy", Some("吃饭"), "招商银行", Some("京东")));
    assert!(!term_matches("cf", None, "现金", None));
}

#[test]
fn split_terms_by_whitespace() {
    assert_eq!(split_terms("cf 午餐"), vec!["cf", "午餐"]);
    assert_eq!(split_terms("  多   词条  "), vec!["多", "词条"]);
    assert!(split_terms("").is_empty());
    assert!(split_terms("   ").is_empty());
    assert_eq!(split_terms("午餐(1)"), vec!["午餐(1)"]);
}

#[test]
fn search_multi_term_combines_merchant_and_note() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a1", "现金", "cash", "CNY", 0);
    insert_merchant(&conn, "m1", "京东");
    insert_txn_merchant(&conn, "t1", "a1", Some("m1"), Some("键盘"), "2026-02-01");
    insert_txn_merchant(&conn, "t2", "a1", Some("m1"), Some("鼠标"), "2026-02-02");
    let res = search(&conn, "京东 键盘").unwrap();
    assert_eq!(res.total, 1);
    assert_eq!(res.items[0].id, "t1");
    let res = search(&conn, "京东 显示器").unwrap();
    assert_eq!(res.total, 0);
}

#[test]
fn search_matches_note_substring_and_account_name() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a1", "招商银行", "bank", "CNY", 0);
    test_support::seed_account(&conn, "a2", "现金", "cash", "CNY", 0);
    insert_txn(&conn, "t1", "a1", None, Some("午餐外卖"), "2026-02-01");
    insert_txn(&conn, "t2", "a2", None, Some("打车"), "2026-02-02");
    let res = search(&conn, "外卖").unwrap();
    assert_eq!(res.total, 1);
    assert_eq!(res.items[0].id, "t1");
    let res = search(&conn, "招商").unwrap();
    assert_eq!(res.total, 1);
    assert_eq!(res.items[0].id, "t1");
}

#[test]
fn search_multi_term_and_combination() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a1", "现金", "cash", "CNY", 0);
    test_support::seed_account(&conn, "a2", "招商银行", "bank", "CNY", 0);
    insert_txn(&conn, "t1", "a1", None, Some("午餐"), "2026-02-01");
    insert_txn(&conn, "t2", "a2", None, Some("午餐"), "2026-02-02");
    let res = search(&conn, "午餐 现金").unwrap();
    assert_eq!(res.total, 1);
    assert_eq!(res.items[0].id, "t1");
    let res = search(&conn, "午餐 招商银行").unwrap();
    assert_eq!(res.total, 1);
    assert_eq!(res.items[0].id, "t2");
    let res = search(&conn, "午餐 晚餐").unwrap();
    assert_eq!(res.total, 0);
}

#[test]
fn search_extreme_page_inputs_do_not_panic() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a1", "现金", "cash", "CNY", 0);
    insert_txn(&conn, "t1", "a1", None, Some("午餐"), "2026-02-01");
    let res = search_paged(&conn, "午餐", usize::MAX, usize::MAX).unwrap();
    assert_eq!(res.total, 1);
    assert_eq!(res.items.len(), 0);
    let res = search_paged(&conn, "午餐", 0, 0).unwrap();
    assert_eq!(res.total, 1);
    assert_eq!(res.items.len(), 1);
}

#[test]
fn search_filters_exclude_soft_deleted_and_deleted_accounts() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a1", "现金", "cash", "CNY", 0);
    test_support::seed_account(&conn, "a2", "已删账户", "cash", "CNY", 0);
    insert_txn_amount(&conn, "t1", "a1", Some("午餐"), "2026-02-01", 1500);
    insert_txn_amount(&conn, "t2", "a2", Some("午餐"), "2026-02-02", 1500);
    conn.execute("UPDATE transactions SET is_deleted=1 WHERE id='t1'", [])
        .unwrap();
    conn.execute("UPDATE accounts SET is_deleted=1 WHERE id='a2'", [])
        .unwrap();
    let res =
        search_transactions_internal(&conn, "", 1, 20, Some(1000), Some(2000), None, None).unwrap();
    assert_eq!(res.total, 0);
}

#[test]
fn search_includes_hidden_account_and_all_kinds() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a1", "无(CNY)", "other", "CNY", 0);
    test_support::seed_account(&conn, "a2", "现金", "cash", "CNY", 0);
    test_support::seed_account(&conn, "a3", "银行", "bank", "CNY", 0);
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
         category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('t1','income',700,'CNY',700,'a1',NULL,NULL,NULL,'退款入账','2026-02-01',?1,?1,1,'test',0)",
        rusqlite::params![test_support::FIXED_NOW],
    )
    .unwrap();
    insert_txn(&conn, "t2", "a2", None, Some("工资"), "2026-02-02");
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
         category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('t3','transfer',3000,'CNY',3000,'a2','a3',NULL,NULL,NULL,'2026-02-03',?1,?1,1,'test',0)",
        rusqlite::params![test_support::FIXED_NOW],
    )
    .unwrap();
    let res = search(&conn, "退款").unwrap();
    assert_eq!(res.total, 1);
    assert_eq!(res.items[0].id, "t1");
    let res = search(&conn, "工资").unwrap();
    assert_eq!(res.total, 1);
    let res = search(&conn, "现金").unwrap();
    assert_eq!(res.total, 2);
    assert_eq!(res.items[0].id, "t3");
    let res = search(&conn, "银行").unwrap();
    assert_eq!(res.total, 1);
    assert_eq!(res.items[0].id, "t3");
}

#[test]
fn account_rename_takes_effect_immediately() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a1", "现金", "cash", "CNY", 0);
    insert_txn(&conn, "t1", "a1", None, Some("午餐"), "2026-02-01");
    let res = search(&conn, "招商银行").unwrap();
    assert_eq!(res.total, 0);
    conn.execute("UPDATE accounts SET name='招商银行' WHERE id='a1'", [])
        .unwrap();
    let res = search(&conn, "招商银行").unwrap();
    assert_eq!(res.total, 1);
}

#[test]
fn category_rename_takes_effect_immediately() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a1", "现金", "cash", "CNY", 0);
    let c1 = seed_category(&conn, "餐饮", "expense");
    insert_txn(&conn, "t1", "a1", Some(&c1), Some("午餐"), "2026-02-01");
    let res = search(&conn, "餐饮").unwrap();
    assert_eq!(res.total, 1);
    assert_eq!(res.items[0].id, "t1");
    conn.execute(
        "UPDATE categories SET name='吃喝' WHERE id=?1",
        rusqlite::params![c1],
    )
    .unwrap();
    let res = search(&conn, "餐饮").unwrap();
    assert_eq!(res.total, 0);
    let res = search(&conn, "吃喝").unwrap();
    assert_eq!(res.total, 1);
    assert_eq!(res.items[0].id, "t1");
}

fn insert_purchase(conn: &Connection, txn_id: &str, sort: i64, name: &str, quantity: i64) {
    conn.execute(
        "INSERT INTO transaction_purchases (transaction_id,sort,name,quantity,category_id,unit_price_cents) \
         VALUES (?1,?2,?3,?4,NULL,NULL)",
        rusqlite::params![txn_id, sort, name, quantity],
    )
    .unwrap();
}

fn insert_txn_order(
    conn: &Connection,
    id: &str,
    account_id: &str,
    note: Option<&str>,
    date: &str,
    source_order_no: &str,
) {
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
         category_id,refund_of_transaction_id,note,source_order_no,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES (?1,'expense',1000,'CNY',1000,?2,NULL,NULL,NULL,?3,?4,?5,?6,?6,1,'test',0)",
        rusqlite::params![
            id,
            account_id,
            note,
            source_order_no,
            date,
            test_support::FIXED_NOW
        ],
    )
    .unwrap();
}

#[test]
fn search_matches_source_order_no() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a1", "现金", "cash", "CNY", 0);
    insert_txn_order(&conn, "t1", "a1", Some("键盘"), "2026-02-01", "JD-9001");
    insert_txn_order(&conn, "t2", "a1", Some("鼠标"), "2026-02-02", "JD_9001");
    insert_txn(&conn, "t3", "a1", None, Some("普通记录"), "2026-02-03");
    let res = search(&conn, "9001").unwrap();
    assert_eq!(res.total, 2);
    let res = search(&conn, "jd-9001").unwrap();
    assert_eq!(res.total, 1);
    assert_eq!(res.items[0].id, "t1");
    let res = search(&conn, "JD-9001 键盘").unwrap();
    assert_eq!(res.total, 1);
    assert_eq!(res.items[0].id, "t1");
    let res = search(&conn, "JD-9001 鼠标").unwrap();
    assert_eq!(res.total, 0);
    let res = search(&conn, "JD-9009").unwrap();
    assert_eq!(res.total, 0);
    let res = search(&conn, "JD_9001").unwrap();
    assert_eq!(res.total, 1);
    assert_eq!(res.items[0].id, "t2");
}

#[test]
fn order_hit_ids_scan_uses_partial_index() {
    let conn = crate::tests::common::open_wired();
    let mut stmt = conn
        .prepare(&format!("EXPLAIN QUERY PLAN {LOAD_ORDER_HIT_IDS_SQL}"))
        .unwrap();
    let details: Vec<String> = stmt
        .query_map(["%9001%"], |r| r.get::<_, String>(3))
        .unwrap()
        .filter_map(|r| r.ok())
        .collect();
    let plan = details.join(" | ");
    assert!(
        plan.contains("USING INDEX idx_transactions_source_order"),
        "订单号命中扫描应走 V035 部分索引，不得全表扫交易表: {plan}"
    );
}

#[test]
fn source_order_no_of_soft_deleted_txn_excluded() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a1", "现金", "cash", "CNY", 0);
    insert_txn_order(&conn, "t1", "a1", Some("键盘"), "2026-02-01", "JD-9001");
    conn.execute("UPDATE transactions SET is_deleted=1 WHERE id='t1'", [])
        .unwrap();
    let res = search(&conn, "9001").unwrap();
    assert_eq!(res.total, 0, "软删交易的订单号不进命中面");
}

#[test]
fn purchase_name_fragment_hits_whole_order() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a1", "现金", "cash", "CNY", 0);
    insert_txn(&conn, "t1", "a1", None, Some("家庭采购"), "2026-02-01");
    insert_purchase(&conn, "t1", 0, "渴望猫粮", 1);
    insert_purchase(&conn, "t1", 1, "洗衣液", 2);
    insert_purchase(&conn, "t1", 2, "纸巾", 3);

    let res = search(&conn, "猫粮").unwrap();
    assert_eq!(res.total, 1);
    assert_eq!(res.items[0].id, "t1");
    assert_eq!(
        res.items[0].purchases.len(),
        3,
        "命中后整单读回全部购买项行，不裁剪命中行"
    );
    assert_eq!(res.items[0].purchases[0].name, "渴望猫粮");

    let res = search(&conn, "洗衣").unwrap();
    assert_eq!(res.total, 1);
    assert_eq!(res.items[0].id, "t1");

    let res = search(&conn, "不存在的商品xyz").unwrap();
    assert_eq!(res.total, 0);
}

#[test]
fn purchase_name_case_folding_and_wildcards_match_note_path() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a1", "现金", "cash", "CNY", 0);
    insert_txn(&conn, "t1", "a1", None, None, "2026-02-01");
    insert_purchase(&conn, "t1", 0, "Royal Canin 猫粮", 1);

    let res = search(&conn, "canin").unwrap();
    assert_eq!(res.total, 1);
    let res = search(&conn, "ROYAL").unwrap();
    assert_eq!(res.total, 1);

    insert_txn(&conn, "t2", "a1", None, None, "2026-02-02");
    insert_purchase(&conn, "t2", 0, "a_b 型号", 1);
    let res = search(&conn, "a_b").unwrap();
    assert_eq!(res.total, 1);
    assert_eq!(res.items[0].id, "t2");
}

#[test]
fn purchase_name_multi_term_and_with_other_fields() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a1", "现金", "cash", "CNY", 0);
    insert_txn(&conn, "t1", "a1", None, Some("家庭采购"), "2026-02-01");
    insert_purchase(&conn, "t1", 0, "渴望猫粮", 1);
    insert_txn(&conn, "t2", "a1", None, Some("猫粮囤货"), "2026-02-02");

    let res = search(&conn, "猫粮 采购").unwrap();
    assert_eq!(res.total, 1);
    assert_eq!(res.items[0].id, "t1");
    let res = search(&conn, "猫粮 洗衣机").unwrap();
    assert_eq!(res.total, 0);
}

#[test]
fn purchase_name_of_soft_deleted_txn_excluded() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a1", "现金", "cash", "CNY", 0);
    insert_txn(&conn, "t1", "a1", None, None, "2026-02-01");
    insert_purchase(&conn, "t1", 0, "渴望猫粮", 1);
    conn.execute("UPDATE transactions SET is_deleted=1 WHERE id='t1'", [])
        .unwrap();
    let res = search(&conn, "猫粮").unwrap();
    assert_eq!(res.total, 0, "软删交易的购买项不进命中面");
}

#[test]
fn stage1_scan_plan_uses_list_order_index() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a1", "现金", "cash", "CNY", 0);
    test_support::seed_account(&conn, "a2", "银行", "bank", "CNY", 0);
    insert_merchant(&conn, "m1", "京东");
    test_support::seed_instrument(&conn, "i1", "600519.SH", "贵州茅台", "CNY", "sh");
    let dicts = load_search_dicts(&conn).unwrap();
    let term_lowers: Vec<TermLowered> = split_terms("yh jd")
        .iter()
        .map(|t| TermLowered {
            lower: t.to_lowercase(),
        })
        .collect();
    let push_sets: [Vec<TermHitPushes>; 3] = [
        vec![
            TermHitPushes {
                purchase: HitPush::Ids(Vec::new()),
                order: HitPush::Ids(Vec::new()),
                to_account: HitPush::Ids(Vec::new()),
                instrument: HitPush::Ids(Vec::new()),
            },
            TermHitPushes {
                purchase: HitPush::Ids(Vec::new()),
                order: HitPush::Ids(Vec::new()),
                to_account: HitPush::Ids(Vec::new()),
                instrument: HitPush::Ids(Vec::new()),
            },
        ],
        vec![
            TermHitPushes {
                purchase: HitPush::Ids(vec!["t1".into()]),
                order: HitPush::Ids(vec!["t1".into()]),
                to_account: HitPush::Ids(vec!["t2".into()]),
                instrument: HitPush::Ids(vec!["t3".into()]),
            },
            TermHitPushes {
                purchase: HitPush::Ids(vec!["t2".into(), "t3".into()]),
                order: HitPush::Ids(vec!["t4".into()]),
                to_account: HitPush::Ids(Vec::new()),
                instrument: HitPush::Ids(Vec::new()),
            },
        ],
        vec![
            TermHitPushes {
                purchase: HitPush::Exists,
                order: HitPush::Exists,
                to_account: HitPush::Exists,
                instrument: HitPush::Exists,
            },
            TermHitPushes {
                purchase: HitPush::Exists,
                order: HitPush::Exists,
                to_account: HitPush::Exists,
                instrument: HitPush::Exists,
            },
        ],
    ];
    let filter_sets: [Vec<Stage1Filter>; 2] = [
        Vec::new(),
        vec![
            Stage1Filter {
                column: "t.amount_native_cents",
                op: ">=",
                value: rusqlite::types::Value::Integer(1_000),
            },
            Stage1Filter {
                column: "t.date",
                op: "<=",
                value: rusqlite::types::Value::Text("2026-12-31".into()),
            },
        ],
    ];
    for pushes in &push_sets {
        for filters in &filter_sets {
            let query = build_stage1_query(&term_lowers, &dicts, pushes, filters);
            let mut stmt = conn
                .prepare(&format!("EXPLAIN QUERY PLAN {}", query.sql))
                .unwrap();
            let details: Vec<String> = stmt
                .query_map(rusqlite::params_from_iter(query.params.iter()), |r| {
                    r.get::<_, String>(3)
                })
                .unwrap()
                .filter_map(|r| r.ok())
                .collect();
            let plan = details.join(" | ");
            assert!(
                plan.contains("idx_transactions_note_search"),
                "下推查询应命中搜索覆盖索引: {plan}"
            );
            if filters.is_empty() {
                assert!(
                    plan.contains("SCAN t USING COVERING INDEX idx_transactions_note_search"),
                    "纯关键字下推应为覆盖索引全扫: {plan}"
                );
            }
            if pushes.iter().any(|p| matches!(p.purchase, HitPush::Exists)) {
                assert!(
                    plan.contains(
                        "SEARCH p USING INDEX sqlite_autoindex_transaction_purchases_1 (transaction_id=?)",
                    ),
                    "EXISTS 退让子查询应走子表主键前缀 seek: {plan}"
                );
            }
            assert!(
                !plan.to_uppercase().contains("TEMP B-TREE"),
                "排序应由索引序满足，不应出现临时 B-tree: {plan}"
            );
        }
    }
}

#[test]
fn streaming_pagination_no_dup_no_gap_and_exact_total() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a1", "现金", "cash", "CNY", 0);
    {
        let tx = conn.unchecked_transaction().unwrap();
        for i in 0..500 {
            let date = format!("2026-{:02}-{:02}", 1 + (i / 28), 1 + (i % 28));
            insert_txn(&tx, &format!("t{i:03}"), "a1", None, Some("午餐"), &date);
        }
        tx.commit().unwrap();
    }
    const PAGE_SIZE: usize = 47;
    let mut seen: Vec<String> = Vec::new();
    let mut page = 1;
    loop {
        let res = search_paged(&conn, "午餐", page, PAGE_SIZE).unwrap();
        for item in &res.items {
            seen.push(item.id.clone());
        }
        if page * PAGE_SIZE >= res.total as usize {
            break;
        }
        page += 1;
    }
    assert_eq!(seen.len(), 500);
    let mut sorted = seen.clone();
    sorted.sort();
    sorted.dedup();
    assert_eq!(sorted.len(), 500);
    let all = search_paged(&conn, "午餐", 1, 200).unwrap();
    assert_eq!(all.total, 500);
}

#[test]
fn search_like_wildcards_match_literally() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a1", "现金", "cash", "CNY", 0);
    insert_txn(&conn, "t1", "a1", None, Some("完成100%"), "2026-02-01");
    insert_txn(&conn, "t2", "a1", None, Some("完成100x"), "2026-02-02");
    insert_txn(&conn, "t3", "a1", None, Some("a_b 测试"), "2026-02-03");
    insert_txn(&conn, "t4", "a1", None, Some("axb 测试"), "2026-02-04");
    insert_txn(&conn, "t5", "a1", None, Some("路径C:\\Users"), "2026-02-05");
    let res = search(&conn, "100%").unwrap();
    assert_eq!(res.total, 1);
    assert_eq!(res.items[0].id, "t1");
    let res = search(&conn, "a_b").unwrap();
    assert_eq!(res.total, 1);
    assert_eq!(res.items[0].id, "t3");
    let res = search(&conn, "C:\\Users").unwrap();
    assert_eq!(res.total, 1);
    assert_eq!(res.items[0].id, "t5");
}

#[test]
fn unicode_non_ascii_case_folding_is_known_boundary() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a1", "现金", "cash", "CNY", 0);
    insert_txn(&conn, "t1", "a1", None, Some("CAFÉ 午餐"), "2026-02-01");
    let res = search(&conn, "café").unwrap();
    assert_eq!(res.total, 0);
    insert_txn(&conn, "t2", "a1", None, Some("ATM 转账"), "2026-02-02");
    let res = search(&conn, "atm").unwrap();
    assert_eq!(res.total, 1);
    assert_eq!(res.items[0].id, "t2");
    let res = search(&conn, "午餐").unwrap();
    assert_eq!(res.total, 1);
}

#[test]
fn pushdown_hit_set_covers_row_semantics() {
    let conn = crate::tests::common::open_wired();
    let accounts: Vec<(&str, &str, bool)> = vec![
        ("a1", "现金", false),
        ("a2", "招商银行", false),
        ("a3", "已删咖啡账户", true),
        ("a4", "咖啡厅账户", false),
    ];
    let merchants: Vec<(&str, &str, bool)> =
        vec![("m1", "京东", false), ("m2", "已删外卖商户", true)];
    let categories: Vec<(&str, bool)> = vec![("c1", false), ("c9", true)];
    for (id, name, deleted) in &accounts {
        test_support::seed_account(&conn, id, name, "cash", "CNY", 0);
        if *deleted {
            conn.execute("UPDATE accounts SET is_deleted=1 WHERE id=?1", [id])
                .unwrap();
        }
    }
    for (id, name, deleted) in &merchants {
        insert_merchant(&conn, id, name);
        if *deleted {
            conn.execute("UPDATE merchants SET is_deleted=1 WHERE id=?1", [id])
                .unwrap();
        }
    }
    let mut category_ids: HashMap<&str, String> = HashMap::new();
    for (key, deleted) in &categories {
        let id = seed_category(&conn, if *deleted { "已删分类" } else { "餐饮" }, "expense");
        if *deleted {
            conn.execute(
                "UPDATE categories SET is_deleted=1 WHERE id=?1",
                rusqlite::params![id],
            )
            .unwrap();
        }
        category_ids.insert(*key, id);
    }

    struct FixtureTxn {
        id: String,
        note: Option<&'static str>,
        account_id: &'static str,
        merchant_id: Option<&'static str>,
        category_id: Option<String>,
        deleted: bool,
        purchases: Vec<&'static str>,
    }
    let mut txns: Vec<FixtureTxn> = (0..40)
        .map(|i| FixtureTxn {
            id: format!("r{i:02}"),
            note: Some("普通记录"),
            account_id: "a1",
            merchant_id: None,
            category_id: None,
            deleted: false,
            purchases: Vec::new(),
        })
        .collect();
    txns.push(FixtureTxn {
        id: "t_cafe".into(),
        note: Some("买咖啡"),
        account_id: "a1",
        merchant_id: None,
        category_id: None,
        deleted: false,
        purchases: Vec::new(),
    });
    txns.push(FixtureTxn {
        id: "t_kfc".into(),
        note: Some("kfc炸鸡"),
        account_id: "a1",
        merchant_id: None,
        category_id: None,
        deleted: false,
        purchases: Vec::new(),
    });
    txns.push(FixtureTxn {
        id: "t_wkwy".into(),
        note: Some("万科物业费"),
        account_id: "a1",
        merchant_id: None,
        category_id: None,
        deleted: false,
        purchases: Vec::new(),
    });
    txns.push(FixtureTxn {
        id: "t_zsyh_row".into(),
        note: None,
        account_id: "a2",
        merchant_id: None,
        category_id: None,
        deleted: false,
        purchases: Vec::new(),
    });
    txns.push(FixtureTxn {
        id: "t_jd_row".into(),
        note: Some("键盘"),
        account_id: "a1",
        merchant_id: Some("m1"),
        category_id: None,
        deleted: false,
        purchases: Vec::new(),
    });
    txns.push(FixtureTxn {
        id: "t_delm_row".into(),
        note: Some("外卖历史单"),
        account_id: "a1",
        merchant_id: Some("m2"),
        category_id: None,
        deleted: false,
        purchases: Vec::new(),
    });
    txns.push(FixtureTxn {
        id: "t_mixed".into(),
        note: Some("旧账zsyh导入"),
        account_id: "a1",
        merchant_id: None,
        category_id: None,
        deleted: false,
        purchases: Vec::new(),
    });
    txns.push(FixtureTxn {
        id: "t_abc".into(),
        note: Some("ABC超市"),
        account_id: "a1",
        merchant_id: None,
        category_id: None,
        deleted: false,
        purchases: Vec::new(),
    });
    txns.push(FixtureTxn {
        id: "t_num".into(),
        note: Some("会员123"),
        account_id: "a1",
        merchant_id: None,
        category_id: None,
        deleted: false,
        purchases: Vec::new(),
    });
    txns.push(FixtureTxn {
        id: "t_pct".into(),
        note: Some("完成100%"),
        account_id: "a1",
        merchant_id: None,
        category_id: None,
        deleted: false,
        purchases: Vec::new(),
    });
    txns.push(FixtureTxn {
        id: "t_und".into(),
        note: Some("a_b测试"),
        account_id: "a1",
        merchant_id: None,
        category_id: None,
        deleted: false,
        purchases: Vec::new(),
    });
    txns.push(FixtureTxn {
        id: "t_bs".into(),
        note: Some("x\\y路径"),
        account_id: "a1",
        merchant_id: None,
        category_id: None,
        deleted: false,
        purchases: Vec::new(),
    });
    txns.push(FixtureTxn {
        id: "t_both".into(),
        note: Some("咖啡报销"),
        account_id: "a1",
        merchant_id: None,
        category_id: None,
        deleted: false,
        purchases: Vec::new(),
    });
    txns.push(FixtureTxn {
        id: "t_accdel".into(),
        note: Some("咖啡"),
        account_id: "a3",
        merchant_id: None,
        category_id: None,
        deleted: false,
        purchases: Vec::new(),
    });
    txns.push(FixtureTxn {
        id: "t_catdel".into(),
        note: Some("咖啡"),
        account_id: "a1",
        merchant_id: None,
        category_id: Some(category_ids["c9"].clone()),
        deleted: false,
        purchases: Vec::new(),
    });
    txns.push(FixtureTxn {
        id: "t_txndel".into(),
        note: Some("咖啡"),
        account_id: "a1",
        merchant_id: None,
        category_id: None,
        deleted: true,
        purchases: Vec::new(),
    });
    txns.push(FixtureTxn {
        id: "t_kfacct".into(),
        note: Some("聚餐"),
        account_id: "a4",
        merchant_id: None,
        category_id: None,
        deleted: false,
        purchases: Vec::new(),
    });
    txns.push(FixtureTxn {
        id: "t_cat".into(),
        note: Some("普通记录"),
        account_id: "a1",
        merchant_id: None,
        category_id: None,
        deleted: false,
        purchases: vec!["渴望猫粮", "猫砂"],
    });
    txns.push(FixtureTxn {
        id: "t_canin".into(),
        note: None,
        account_id: "a1",
        merchant_id: None,
        category_id: None,
        deleted: false,
        purchases: vec!["Royal Canin"],
    });
    txns.push(FixtureTxn {
        id: "t_catnote".into(),
        note: Some("猫粮报销"),
        account_id: "a1",
        merchant_id: None,
        category_id: None,
        deleted: false,
        purchases: vec!["洗衣液"],
    });
    txns.push(FixtureTxn {
        id: "t_pctitem".into(),
        note: Some("普通记录"),
        account_id: "a1",
        merchant_id: None,
        category_id: None,
        deleted: false,
        purchases: vec!["a_b 100%"],
    });
    txns.push(FixtureTxn {
        id: "t_itemdel".into(),
        note: Some("普通记录"),
        account_id: "a1",
        merchant_id: None,
        category_id: None,
        deleted: true,
        purchases: vec!["渴望猫粮"],
    });
    {
        let dbtx = conn.unchecked_transaction().unwrap();
        for (i, t) in txns.iter().enumerate() {
            let date = format!("2026-01-{:02}", 1 + i % 28);
            insert_txn_merchant(&dbtx, &t.id, t.account_id, t.merchant_id, t.note, &date);
            if let Some(cid) = &t.category_id {
                dbtx.execute(
                    "UPDATE transactions SET category_id=?1 WHERE id=?2",
                    rusqlite::params![cid, t.id],
                )
                .unwrap();
            }
            if t.deleted {
                dbtx.execute("UPDATE transactions SET is_deleted=1 WHERE id=?1", [&t.id])
                    .unwrap();
            }
            for (sort, name) in t.purchases.iter().enumerate() {
                dbtx.execute(
                    "INSERT INTO transaction_purchases \
                     (transaction_id,sort,name,quantity,category_id,unit_price_cents) \
                     VALUES (?1,?2,?3,1,NULL,NULL)",
                    rusqlite::params![t.id, sort as i64, name],
                )
                .unwrap();
            }
        }
        dbtx.commit().unwrap();
    }

    let account_by_id: HashMap<&str, (&str, bool)> =
        accounts.iter().map(|(id, n, d)| (*id, (*n, *d))).collect();
    let merchant_by_id: HashMap<&str, &str> =
        merchants.iter().map(|(id, n, _)| (*id, *n)).collect();
    let category_info: HashMap<String, (&str, bool)> = categories
        .iter()
        .map(|(key, d)| {
            (
                category_ids[*key].clone(),
                (if *d { "已删分类" } else { "餐饮" }, *d),
            )
        })
        .collect();
    let expected_hits = |terms: &[&str]| -> BTreeSet<String> {
        txns.iter()
            .filter(|t| {
                if t.deleted {
                    return false;
                }
                let Some((name, deleted)) = account_by_id.get(t.account_id) else {
                    return false;
                };
                if *deleted {
                    return false;
                }
                if let Some(cid) = &t.category_id
                    && category_info.get(cid).map(|(_, d)| *d).unwrap_or(false)
                {
                    return false;
                }
                let merchant_name = t.merchant_id.and_then(|m| merchant_by_id.get(m).copied());
                let category_name = t
                    .category_id
                    .as_ref()
                    .and_then(|cid| category_info.get(cid))
                    .filter(|(_, d)| !*d)
                    .map(|(n, _)| *n);
                terms.iter().all(|term| {
                    let term_lower = term.to_lowercase();
                    t.note
                        .map(|n| n.to_lowercase().contains(&term_lower))
                        .unwrap_or(false)
                        || term_matches_text(&term_lower, name)
                        || merchant_name
                            .map(|m| term_matches_text(&term_lower, m))
                            .unwrap_or(false)
                        || category_name
                            .map(|c| term_matches_text(&term_lower, c))
                            .unwrap_or(false)
                        || t.purchases
                            .iter()
                            .any(|n| n.to_lowercase().contains(&term_lower))
                })
            })
            .map(|t| t.id.to_string())
            .collect()
    };
    let actual_hits = |query: &str| -> BTreeSet<String> {
        let res = search_paged(&conn, query, 1, 200).unwrap();
        res.items.iter().map(|t| t.id.clone()).collect()
    };
    let matrix: Vec<(&str, Vec<&str>)> = vec![
        ("中文子串", vec!["咖啡"]),
        ("拼音词命中字典不命中备注", vec!["kf"]),
        ("拼音长词备注仍按字面", vec!["wkwy"]),
        ("账户名拼音首字母", vec!["zsyh"]),
        ("商户名原文", vec!["京东"]),
        ("商户名拼音首字母", vec!["jd"]),
        ("软删商户名仍可搜", vec!["已删外卖商户"]),
        ("混合输入", vec!["招zsyh"]),
        ("多词条AND", vec!["咖啡", "报销"]),
        ("ASCII大写", vec!["ABC"]),
        ("ASCII小写", vec!["abc"]),
        ("数字", vec!["123"]),
        ("标点百分号", vec!["100%"]),
        ("标点下划线", vec!["a_b"]),
        ("标点反斜杠", vec!["x\\y"]),
        ("商品名片段", vec!["猫粮"]),
        ("商品名多件其一", vec!["洗衣液"]),
        ("商品名ASCII小写", vec!["canin"]),
        ("商品名ASCII大写", vec!["CANIN"]),
        ("商品名与备注AND", vec!["猫粮", "报销"]),
        ("商品名与商品名AND", vec!["猫粮", "洗衣液"]),
        ("商品名标点字面", vec!["a_b"]),
        ("商品名零命中", vec!["狗粮"]),
        ("零命中", vec!["不存在的词条xyz"]),
        ("高命中", vec!["记录"]),
        ("高命中加词条", vec!["记录", "普通"]),
    ];
    for (label, terms) in matrix {
        let expected = expected_hits(&terms);
        let actual = actual_hits(&terms.join(" "));
        assert!(
            expected.is_subset(&actual),
            "「{label}」SQL 下推命中集合必须覆盖旧实现（不漏）: 缺失 {:?}",
            expected.difference(&actual).collect::<Vec<_>>()
        );
        assert_eq!(
            expected.len(),
            actual.len(),
            "「{label}」命中数应与预期语义一致（无误命中）"
        );
    }
}

#[test]
fn search_matches_category_root_child_and_purchase_category() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a1", "现金", "cash", "CNY", 0);
    let root = seed_category(&conn, "餐饮", "expense");
    let child_id = "cat-coffee";
    conn.execute(
        "INSERT INTO categories (id,name,kind,parent_id,sort_order,created_at,updated_at,version,device_id,is_deleted) \
         VALUES (?1,'咖啡','expense',?2,1,?3,?3,1,'test',0)",
        rusqlite::params![child_id, root, test_support::FIXED_NOW],
    )
    .unwrap();
    let other_cat = seed_category(&conn, "日用", "expense");
    insert_txn(
        &conn,
        "t_root",
        "a1",
        Some(&root),
        Some("聚餐"),
        "2026-02-01",
    );
    insert_txn(
        &conn,
        "t_child",
        "a1",
        Some(child_id),
        Some("拿铁"),
        "2026-02-02",
    );
    insert_txn(
        &conn,
        "t_purchase_cat",
        "a1",
        Some(&other_cat),
        Some("超市"),
        "2026-02-03",
    );
    conn.execute(
        "INSERT INTO transaction_purchases (transaction_id,sort,name,quantity,category_id,unit_price_cents) \
         VALUES ('t_purchase_cat',0,'挂耳包',1,?1,NULL)",
        rusqlite::params![child_id],
    )
    .unwrap();

    let hit_root = search(&conn, "餐饮").unwrap();
    let ids: BTreeSet<&str> = hit_root.items.iter().map(|t| t.id.as_str()).collect();
    assert_eq!(ids, BTreeSet::from(["t_root", "t_child", "t_purchase_cat"]));

    let hit_child = search(&conn, "咖啡").unwrap();
    let ids: BTreeSet<&str> = hit_child.items.iter().map(|t| t.id.as_str()).collect();
    assert_eq!(ids, BTreeSet::from(["t_child", "t_purchase_cat"]));

    let hit_root_py = search(&conn, "cy").unwrap();
    let ids: BTreeSet<&str> = hit_root_py.items.iter().map(|t| t.id.as_str()).collect();
    assert_eq!(ids, BTreeSet::from(["t_root", "t_child", "t_purchase_cat"]));

    let hit_path_py = search(&conn, "cykf").unwrap();
    let ids: BTreeSet<&str> = hit_path_py.items.iter().map(|t| t.id.as_str()).collect();
    assert_eq!(ids, BTreeSet::from(["t_child", "t_purchase_cat"]));

    conn.execute(
        "UPDATE categories SET is_deleted=1 WHERE id=?1",
        rusqlite::params![root],
    )
    .unwrap();
    let after_parent_del = search(&conn, "餐饮").unwrap();
    assert_eq!(after_parent_del.total, 0);
    let child_still_hits = search(&conn, "咖啡").unwrap();
    assert_eq!(child_still_hits.total, 2);
}

#[test]
fn search_matches_to_account_name_and_pinyin_excluding_deleted() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a_src", "现金", "cash", "CNY", 0);
    test_support::seed_account(&conn, "a_dst", "招商银行", "bank", "CNY", 0);
    test_support::seed_account(&conn, "a_del", "已删收款卡", "bank", "CNY", 0);
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
         category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('t_tr','transfer',5000,'CNY',5000,'a_src','a_dst',NULL,NULL,'内部划转','2026-02-01',?1,?1,1,'test',0)",
        rusqlite::params![test_support::FIXED_NOW],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
         category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('t_tr_del','transfer',3000,'CNY',3000,'a_src','a_del',NULL,NULL,'旧划转','2026-02-02',?1,?1,1,'test',0)",
        rusqlite::params![test_support::FIXED_NOW],
    )
    .unwrap();
    conn.execute("UPDATE accounts SET is_deleted=1 WHERE id='a_del'", [])
        .unwrap();

    let by_name = search(&conn, "招商银行").unwrap();
    assert_eq!(by_name.total, 1);
    assert_eq!(by_name.items[0].id, "t_tr");

    let by_py = search(&conn, "zsyh").unwrap();
    assert_eq!(by_py.total, 1);
    assert_eq!(by_py.items[0].id, "t_tr");

    let by_deleted = search(&conn, "已删收款卡").unwrap();
    assert_eq!(by_deleted.total, 0);
}

#[test]
fn search_matches_instrument_symbol_name_and_convert_target() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a_inv", "券商账户", "investment", "CNY", 0);
    test_support::seed_instrument(&conn, "i_mt", "600519.SH", "贵州茅台", "CNY", "sh");
    test_support::seed_instrument(&conn, "i_nv", "NVDA", "英伟达", "USD", "nasdaq");

    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
         category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('t_buy','buy',10000,'CNY',10000,'a_inv',NULL,NULL,NULL,NULL,'2026-02-01',?1,?1,1,'test',0)",
        rusqlite::params![test_support::FIXED_NOW],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO security_transactions (transaction_id,instrument_id,action,quantity,price_cents,fee_cents) \
         VALUES ('t_buy','i_mt','buy',1.0,1000000,0)",
        [],
    )
    .unwrap();

    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
         category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('t_conv','convert',5000,'CNY',5000,'a_inv',NULL,NULL,NULL,NULL,'2026-02-02',?1,?1,1,'test',0)",
        rusqlite::params![test_support::FIXED_NOW],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO security_transactions \
         (transaction_id,instrument_id,action,quantity,price_cents,fee_cents,to_instrument_id,to_quantity,out_amount_cents,in_amount_cents) \
         VALUES ('t_conv','i_mt','convert',0.5,1000000,0,'i_nv',1.0,5000,5000)",
        [],
    )
    .unwrap();

    let by_symbol = search(&conn, "600519").unwrap();
    assert_eq!(by_symbol.total, 2);

    let by_name = search(&conn, "贵州茅台").unwrap();
    assert_eq!(by_name.total, 2);

    let by_name_py = search(&conn, "gzmt").unwrap();
    assert_eq!(by_name_py.total, 2);

    let by_target = search(&conn, "nvda").unwrap();
    assert_eq!(by_target.total, 1);
    assert_eq!(by_target.items[0].id, "t_conv");

    let by_target_py = search(&conn, "ywd").unwrap();
    assert_eq!(by_target_py.total, 1);
    assert_eq!(by_target_py.items[0].id, "t_conv");

    let numeric_substr = search(&conn, "51").unwrap();
    assert_eq!(numeric_substr.total, 2);
    let no_skip_subseq = search(&conn, "619").unwrap();
    assert_eq!(no_skip_subseq.total, 0);
}

#[test]
fn search_summary_follows_kind_mapping_and_ignores_pagination() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a1", "现金", "cash", "CNY", 0);
    test_support::seed_account(&conn, "a2", "银行", "bank", "CNY", 0);
    let rows = [
        ("t1", "income", 5000, "CNY", 5000, None::<&str>),
        ("t2", "dividend", 500, "CNY", 500, None),
        ("t3", "expense", 2000, "USD", 14000, None),
        ("t4", "refund", 400, "CNY", 400, None),
        ("t5", "transfer", 3000, "CNY", 3000, Some("a2")),
        ("t6", "buy", 8000, "CNY", 8000, None),
        ("t7", "sell", 2500, "CNY", 2500, None),
        ("t8", "split", 1234, "CNY", 1234, None),
    ];
    for (i, (id, kind, amt, cur, native, to_acc)) in rows.iter().enumerate() {
        conn.execute(
            "INSERT INTO transactions \
             (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
             category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
             VALUES (?1,?2,?3,?4,?5,'a1',?6,NULL,NULL,'汇总样本',?7,?8,?8,1,'test',0)",
            rusqlite::params![
                id,
                kind,
                amt,
                cur,
                native,
                to_acc,
                format!("2026-02-{:02}", i + 1),
                test_support::FIXED_NOW
            ],
        )
        .unwrap();
    }

    let expected = TransactionSearchSummary {
        income_net_cents: 5500,
        expense_net_cents: 13600,
        transfer_cents: 3000,
        buy_cents: 8000,
        sell_cents: 2500,
    };

    let page1 = search_paged(&conn, "汇总样本", 1, 2).unwrap();
    assert_eq!(page1.total, 8);
    assert_eq!(page1.items.len(), 2);
    assert_eq!(page1.summary, expected);

    let page3 = search_paged(&conn, "汇总样本", 3, 2).unwrap();
    assert_eq!(page3.total, 8);
    assert_eq!(page3.items.len(), 2);
    assert_eq!(page3.summary, expected);

    let filter_only = search_transactions_internal(
        &conn,
        "",
        1,
        2,
        None,
        None,
        Some("2026-02-01"),
        Some("2026-02-28"),
    )
    .unwrap();
    assert_eq!(filter_only.total, 8);
    assert_eq!(filter_only.items.len(), 2);
    assert_eq!(filter_only.summary, expected);

    let empty = search(&conn, "无匹配汇总xyz").unwrap();
    assert_eq!(empty.total, 0);
    assert_eq!(empty.summary, TransactionSearchSummary::default());
}

#[test]
fn large_hit_set_over_10k_uses_cte_and_returns_exact_summary() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "a1", "现金", "cash", "CNY", 0);
    test_support::seed_account(&conn, "a2", "银行", "bank", "CNY", 0);
    let total_rows: i64 = 10_005;
    let mut expected = TransactionSearchSummary::default();
    {
        let tx = conn.unchecked_transaction().unwrap();
        let mut stmt = tx
            .prepare(
                "INSERT INTO transactions \
                 (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
                 category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
                 VALUES (?1,?2,?3,'CNY',?3,'a1',?4,NULL,NULL,?5,?6,?7,?7,1,'dev',0)",
            )
            .unwrap();
        for i in 0..total_rows {
            let (kind, amount, to_acc) = match i % 5 {
                0 => {
                    expected.expense_net_cents += 100;
                    ("expense", 100i64, None::<&str>)
                }
                1 => {
                    expected.income_net_cents += 200;
                    ("income", 200i64, None)
                }
                2 => {
                    expected.expense_net_cents -= 30;
                    ("refund", 30i64, None)
                }
                3 => {
                    expected.transfer_cents += 400;
                    ("transfer", 400i64, Some("a2"))
                }
                _ => {
                    expected.buy_cents += 500;
                    ("buy", 500i64, None)
                }
            };
            let date = format!("2026-{:02}-{:02}", 1 + ((i / 28) % 12), 1 + (i % 28));
            let id = format!("t-large-{i:05}");
            stmt.execute(rusqlite::params![
                id,
                kind,
                amount,
                to_acc,
                "大批次样本",
                date,
                test_support::FIXED_NOW
            ])
            .unwrap();
        }
        drop(stmt);
        tx.commit().unwrap();
    }

    let page1 = search_paged(&conn, "大批次样本", 1, 20).unwrap();
    assert_eq!(page1.total, total_rows);
    assert_eq!(page1.items.len(), 20);
    assert_eq!(page1.summary, expected);

    let last_page = search_paged(&conn, "大批次样本", 501, 20).unwrap();
    assert_eq!(last_page.total, total_rows);
    assert_eq!(last_page.items.len(), 5);
    assert_eq!(last_page.summary, expected);

    let dicts = load_search_dicts(&conn).unwrap();
    let terms = vec![TermLowered {
        lower: "大批次".to_string(),
    }];
    let pushes = vec![TermHitPushes {
        purchase: HitPush::Ids(vec!["t-large-00001".into(), "t-large-00002".into()]),
        order: HitPush::Ids(Vec::new()),
        to_account: HitPush::Ids(Vec::new()),
        instrument: HitPush::Ids(Vec::new()),
    }];
    let query = build_stage1_query(&terms, &dicts, &pushes, &[]);
    assert!(
        query.sql.starts_with("WITH h0(id) AS (VALUES "),
        "pushed hit IDs 应经 VALUES CTE 触发 SQLite Bloom filter: {}",
        query.sql
    );
    assert!(
        query.sql.contains("t.id IN (SELECT id FROM h0)"),
        "term_clause 应引用 h0 CTE: {}",
        query.sql
    );
}
