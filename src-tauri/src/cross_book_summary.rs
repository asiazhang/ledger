pub use ledger_app_core::cross_book_summary::{
    BookInvestmentReading, CrossBookBookRow, CrossBookBookStatus, CrossBookInvestmentSummary,
    MergedTotals, collect_other_books, merge_readings, read_active_book_and_merge,
    read_book_investment,
};

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::snapshot_probe::{self, InjectionOutcome};
    use crate::test_support::{ScratchDir, open_file, seed_account, seed_exchange_rate};
    use ledger_investment as investment;

    #[test]
    fn active_book_merge_shares_snapshot_between_readings_and_fx() {
        let dir = ScratchDir::new("cross-book-fx-read-snapshot");
        let mut conn = open_file(dir.path());
        seed_account(&conn, "acc-cny", "投资账户", "investment", "CNY", 200_000);
        ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
        seed_exchange_rate(&conn, "USD", "CNY", 7.0);
        let other_book = BookInvestmentReading {
            native_currency: "USD".into(),
            holding_totals: vec![investment::CurrencyHoldingTotals {
                currency_code: "USD".into(),
                market_value_cents: Some(1_000_000),
                unrealized_pnl_cents: Some(200_000),
            }],
            cumulative_pnl: vec![],
            investable_assets: Some(("USD".into(), 500_000)),
        };

        let before = read_active_book_and_merge(vec![other_book], vec![], &conn).unwrap();

        snapshot_probe::arm(
            &mut conn,
            dir.path(),
            "FROM exchange_rates",
            &[
                "UPDATE exchange_rates SET rate = 14.0 WHERE base_code = 'USD' AND quote_code = 'CNY'",
            ],
        );
        let other_book = BookInvestmentReading {
            native_currency: "USD".into(),
            holding_totals: vec![investment::CurrencyHoldingTotals {
                currency_code: "USD".into(),
                market_value_cents: Some(1_000_000),
                unrealized_pnl_cents: Some(200_000),
            }],
            cumulative_pnl: vec![],
            investable_assets: Some(("USD".into(), 500_000)),
        };
        let after = read_active_book_and_merge(vec![other_book], vec![], &conn).unwrap();

        let outcome = snapshot_probe::outcome();
        assert!(
            outcome != InjectionOutcome::NotFired,
            "探针未命中 merge 的汇率取数（marker 漂移或未臂装），断言失去意义：{outcome:?}"
        );
        assert!(before.converted, "他本 USD 组应触发折算口径标注");
        assert_eq!(
            before.market_value_cents, after.market_value_cents,
            "合并持仓市值必须与基线同时点——活动本读数与汇率折算同快照"
        );
        assert_eq!(
            before.investable_assets_cents, after.investable_assets_cents,
            "可投资资产必须与基线同时点"
        );
        assert_eq!(
            before.target_currency, after.target_currency,
            "目标币种不应漂移"
        );
    }

    #[test]
    fn read_book_investment_is_one_snapshot_under_concurrent_write() {
        let dir = ScratchDir::new("cross-book-read-snapshot");
        let mut conn = open_file(dir.path());
        seed_account(&conn, "acc-inv", "投资账户", "investment", "CNY", 200_000);
        ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
        seed_exchange_rate(&conn, "CNY", "CNY", 1.0);

        let before = read_book_investment(&conn).unwrap();

        snapshot_probe::arm(
            &mut conn,
            dir.path(),
            "is_hidden=0",
            &[
                "UPDATE account_balance_cache SET balance_cents = balance_cents + 5555 WHERE account_id = 'acc-inv'",
            ],
        );
        let after = read_book_investment(&conn).unwrap();

        let outcome = snapshot_probe::outcome();
        assert!(
            outcome != InjectionOutcome::NotFired,
            "探针未命中现金腿（marker 漂移或未臂装），断言失去意义：{outcome:?}"
        );
        assert!(
            before.investable_assets.is_some(),
            "种子应产出可投资资产读数（否则对拍空转）"
        );
        assert_eq!(
            before.investable_assets, after.investable_assets,
            "可投资资产必须与基线同时点——注入写要么整体进快照、要么整体不进"
        );
        assert_eq!(
            before.native_currency, after.native_currency,
            "本位币不应漂移"
        );
    }

    #[test]
    fn mixed_currencies_convert_and_flag() {
        let readings = vec![
            BookInvestmentReading {
                native_currency: "CNY".into(),
                holding_totals: vec![
                    totals("CNY", Some(100_000), Some(10_000)),
                    totals("USD", None, Some(2_000)),
                ],
                cumulative_pnl: vec![cumulative("USD", 3_000)],
                investable_assets: Some(("CNY".into(), 110_000)),
            },
            BookInvestmentReading {
                native_currency: "USD".into(),
                holding_totals: vec![totals("USD", Some(12_000), Some(2_000))],
                cumulative_pnl: vec![cumulative("HKD", 700)],
                investable_assets: Some(("USD".into(), 14_000)),
            },
        ];
        let merged = merge_readings(&readings, "CNY", &mut |cents, _cur| Ok(cents * 7)).unwrap();
        assert!(merged.converted);
        assert_eq!(merged.market_value_cents, 100_000 + 12_000 * 7);
        assert_eq!(merged.unrealized_pnl_cents, 10_000 + (2_000 + 2_000) * 7);
        assert_eq!(merged.cumulative_pnl_cents, 3_000 * 7 + 700 * 7);
        assert_eq!(merged.investable_assets_cents, 110_000 + 14_000 * 7);
    }

    #[test]
    fn base_currency_divergence_flags_converted_even_without_amount_conversion() {
        let readings = vec![BookInvestmentReading {
            native_currency: "USD".into(),
            holding_totals: vec![totals("CNY", Some(100_000), Some(10_000))],
            cumulative_pnl: vec![],
            investable_assets: Some(("CNY".into(), 110_000)),
        }];
        let merged = merge_readings(&readings, "CNY", &mut |_cents, _cur| {
            panic!("金额全部同币种，不应触发折算闭包")
        })
        .unwrap();
        assert!(merged.converted, "位币不一致应置折算口径标注");
        assert_eq!(merged.investable_assets_cents, 110_000);
    }

    fn totals(
        currency: &str,
        market: Option<i64>,
        unrealized: Option<i64>,
    ) -> investment::CurrencyHoldingTotals {
        investment::CurrencyHoldingTotals {
            currency_code: currency.into(),
            market_value_cents: market,
            unrealized_pnl_cents: unrealized,
        }
    }

    fn cumulative(currency: &str, cents: i64) -> investment::CurrencyCumulativePnl {
        investment::CurrencyCumulativePnl {
            currency_code: currency.into(),
            cumulative_pnl_cents: cents,
        }
    }
}
