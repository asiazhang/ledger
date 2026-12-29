use std::sync::Arc;

use ledger_app_core::ledger_infra::events::SignalEmitter;
use ledger_app_core::ledger_infra::signals::{WriteEvidence, WriteOp};
use ledger_app_core::ledger_investment as investment_domain;
use ledger_app_core::ledger_market_sync::{
    FX_SYNC_GATE, FacadeWriteSession, FxProgressEmitter, FxSyncChannels, ProgressEmitter,
    SyncFetchChannels, WriteWitness, do_incremental_sync_channels, fetch_fund_quote_production,
    fetch_stock_quote_production, sync_fx_rates_guarded,
};
use ledger_app_core::write_entry::{Outcome, SegmentedFailure, write_entry_segmented_async};
use nsh_core::JsonValue;
use nsh_core::prelude::*;

use crate::support::{
    check_gate, event_bus, finish_json, from_json, from_opt_json, gated_read, gated_write_string,
    gated_write_unit, to_js_error,
};

#[module]
#[doc = "投资持仓、标的、行情与汇率模块。"]
pub struct LedgerInvestment;

#[module]
impl LedgerInvestment {
    #[doc = "查询当前持仓列表。"]
    pub async fn list_holdings() -> Result<JsonValue, JsError> {
        gated_read("list_holdings", investment_domain::list_holdings).await
    }

    #[doc = "查询投资总览指标。"]
    pub async fn investment_overview() -> Result<JsonValue, JsError> {
        gated_read(
            "investment_overview",
            investment_domain::query_investment_overview,
        )
        .await
    }

    #[doc = "查询标的行情价格时效性状态。"]
    pub async fn instrument_price_staleness() -> Result<JsonValue, JsError> {
        gated_read(
            "instrument_price_staleness",
            investment_domain::instrument_price_staleness,
        )
        .await
    }

    #[doc = "查询投资组合市值趋势。"]
    pub async fn portfolio_value_trend(filter: Option<JsonValue>) -> Result<JsonValue, JsError> {
        let filter: investment_domain::TrendRange = from_opt_json(filter).map_err(to_js_error)?;
        gated_read("portfolio_value_trend", move |conn| {
            investment_domain::query_portfolio_value_trend(conn, &filter)
        })
        .await
    }

    #[doc = "查询已实现盈亏汇总。"]
    pub async fn realized_pnl_summary(filter: Option<JsonValue>) -> Result<JsonValue, JsError> {
        let filter: investment_domain::PnlFilter = match filter {
            None | Some(JsonValue::Null) => investment_domain::PnlFilter {
                account_id: None,
                instrument_id: None,
            },
            Some(value) => from_json(value).map_err(to_js_error)?,
        };
        gated_read("realized_pnl_summary", move |conn| {
            investment_domain::query_realized_pnl_summary(conn, &filter)
        })
        .await
    }

    #[doc = "查询累计盈亏汇总。"]
    pub async fn cumulative_pnl_summary() -> Result<JsonValue, JsError> {
        gated_read(
            "cumulative_pnl_summary",
            investment_domain::query_cumulative_pnl_summary,
        )
        .await
    }

    #[doc = "查询按本位币折算的累计盈亏总额。"]
    pub async fn cumulative_pnl_native_total() -> Result<JsonValue, JsError> {
        gated_read(
            "cumulative_pnl_native_total",
            investment_domain::query_cumulative_pnl_native_total,
        )
        .await
    }

    #[doc = "查询资金加权收益率汇总。"]
    pub async fn money_weighted_return_summary(
        range: Option<JsonValue>,
    ) -> Result<JsonValue, JsError> {
        let range: investment_domain::MwrRange = from_opt_json(range).map_err(to_js_error)?;
        gated_read("money_weighted_return_summary", move |conn| {
            investment_domain::query_money_weighted_return_summary(conn, &range)
        })
        .await
    }

    #[doc = "查询汇率记录列表。"]
    pub async fn list_exchange_rates() -> Result<JsonValue, JsError> {
        gated_read(
            "list_exchange_rates",
            investment_domain::list_exchange_rates,
        )
        .await
    }

    #[doc = "创建汇率记录并返回记录 ID。"]
    pub async fn create_exchange_rate(input: JsonValue) -> Result<String, JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_string(
            "create_exchange_rate",
            WriteOp::CreateExchangeRate,
            move |conn| investment_domain::create_exchange_rate(conn, input).map(Outcome::Silent),
        )
        .await
    }

    #[doc = "查询市场价格记录列表。"]
    pub async fn list_market_prices() -> Result<JsonValue, JsError> {
        gated_read("list_market_prices", investment_domain::list_market_prices).await
    }

    #[doc = "创建市场价格记录并返回记录 ID。"]
    pub async fn create_market_price(input: JsonValue) -> Result<String, JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_string(
            "create_market_price",
            WriteOp::CreateMarketPrice,
            move |conn| investment_domain::create_market_price(conn, input).map(Outcome::Silent),
        )
        .await
    }

    #[doc = "按可选筛选条件查询标的列表。"]
    pub async fn list_instruments(filter: Option<JsonValue>) -> Result<JsonValue, JsError> {
        let filter: investment_domain::InstrumentListFilter =
            from_opt_json(filter).map_err(to_js_error)?;
        gated_read("list_instruments", move |conn| {
            investment_domain::list_instruments(conn, &filter)
        })
        .await
    }

    #[doc = "删除指定标的。"]
    pub async fn delete_instrument(id: String) -> Result<(), JsError> {
        gated_write_unit(
            "delete_instrument",
            WriteOp::DeleteInstrument,
            move |conn| investment_domain::delete_instrument(conn, &id).map(Outcome::Silent),
        )
        .await
    }

    #[doc = "更新自建标的名称与市场。"]
    pub async fn update_instrument_manual(
        id: String,
        name: String,
        market: String,
    ) -> Result<(), JsError> {
        gated_write_unit(
            "update_instrument_manual",
            WriteOp::UpdateInstrumentManual,
            move |conn| {
                investment_domain::update_instrument_manual(conn, &id, &name, &market)
                    .map(Outcome::Silent)
            },
        )
        .await
    }

    #[doc = "按可选筛选条件查询投资交易列表。"]
    pub async fn list_investment_transactions(
        filter: Option<JsonValue>,
    ) -> Result<JsonValue, JsError> {
        let filter: investment_domain::InvestmentTransactionListFilter =
            from_opt_json(filter).map_err(to_js_error)?;
        gated_read("list_investment_transactions", move |conn| {
            investment_domain::list_investment_transactions(conn, &filter)
        })
        .await
    }

    #[doc = "查询交易关联的买卖成交详情。"]
    pub async fn get_transaction_trade(id: String) -> Result<JsonValue, JsError> {
        gated_read("get_transaction_trade", move |conn| {
            investment_domain::get_transaction_trade(conn, &id)
        })
        .await
    }

    #[doc = "查询交易关联的份额转换详情。"]
    pub async fn get_transaction_convert(id: String) -> Result<JsonValue, JsError> {
        gated_read("get_transaction_convert", move |conn| {
            investment_domain::get_transaction_convert(conn, &id)
        })
        .await
    }

    #[doc = "查询交易关联的拆合股详情。"]
    pub async fn get_transaction_split(id: String) -> Result<JsonValue, JsError> {
        gated_read("get_transaction_split", move |conn| {
            investment_domain::get_transaction_split(conn, &id)
        })
        .await
    }

    #[doc = "按基金代码拉取行情并添加基金标的。"]
    pub async fn add_fund_by_code(code: String) -> Result<JsonValue, JsError> {
        investment_domain::validate_fund_code(&code).map_err(to_js_error)?;
        let code_for_fetch = code.clone();
        let rt = check_gate("add_fund_by_code").map_err(to_js_error)?;
        let handle = rt.write_handle().map_err(to_js_error)?;
        let emitter: Arc<dyn SignalEmitter> = rt.emitter.clone();
        let quote = fetch_fund_quote_production(&code_for_fetch)
            .await
            .map_err(to_js_error)?;
        finish_json(
            ledger_app_core::write_entry::write_entry(
                "add_fund_by_code",
                handle,
                Some(emitter.as_ref()),
                WriteOp::AddFundByCode,
                move |conn| {
                    let mut fetch = |_: &str, _: &str| Ok(quote.clone());
                    investment_domain::add_fund_by_code_with(conn, &code, &mut fetch).map(
                        |result| {
                            let evidence = WriteEvidence::PriceWritten(result.price_written);
                            Outcome::Evidenced(result, evidence)
                        },
                    )
                },
            )
            .await,
        )
    }

    #[doc = "按市场与代码拉取行情并添加股票或场内标的。"]
    pub async fn add_instrument_by_code(
        market: String,
        code: String,
    ) -> Result<JsonValue, JsError> {
        let rt = check_gate("add_instrument_by_code").map_err(to_js_error)?;
        let handle = rt.write_handle().map_err(to_js_error)?;
        let emitter: Arc<dyn SignalEmitter> = rt.emitter.clone();
        let mut fetch = |code: &str, route: investment_domain::StockRoute| {
            let code = code.to_string();
            async move { fetch_stock_quote_production(route, &code).await }
        };
        let quote = investment_domain::fetch_stock_quote_for_add(&market, &code, &mut fetch)
            .await
            .map_err(to_js_error)?;
        finish_json(
            ledger_app_core::write_entry::write_entry(
                "add_instrument_by_code",
                handle,
                Some(emitter.as_ref()),
                WriteOp::AddInstrumentByCode,
                move |conn| {
                    investment_domain::add_stock_instrument_with_quote(conn, &quote).map(|result| {
                        let evidence = WriteEvidence::PriceWritten(result.price_written);
                        Outcome::Evidenced(result, evidence)
                    })
                },
            )
            .await,
        )
    }

    #[doc = "手动创建标的并返回标的 ID。"]
    pub async fn create_instrument(input: JsonValue) -> Result<String, JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_string(
            "create_instrument",
            WriteOp::CreateInstrument,
            move |conn| {
                investment_domain::create_instrument_manual(conn, input).map(Outcome::Silent)
            },
        )
        .await
    }

    #[doc = "为标的录入手动价格。"]
    pub async fn record_manual_price(input: JsonValue) -> Result<JsonValue, JsError> {
        let input: investment_domain::ManualPriceInput = from_json(input).map_err(to_js_error)?;
        let rt = check_gate("record_manual_price").map_err(to_js_error)?;
        let handle = rt.write_handle().map_err(to_js_error)?;
        let emitter: Arc<dyn SignalEmitter> = rt.emitter.clone();
        finish_json(
            ledger_app_core::write_entry::write_entry(
                "record_manual_price",
                handle,
                Some(emitter.as_ref()),
                WriteOp::RecordManualPrice,
                move |conn| {
                    investment_domain::record_manual_price(conn, &input).map(|outcome| {
                        let evidence = WriteEvidence::PriceWritten(outcome.any_written());
                        Outcome::Evidenced(outcome, evidence)
                    })
                },
            )
            .await,
        )
    }
}

#[module]
#[doc = "行情与汇率外部同步模块。"]
pub struct LedgerSync;

#[module]
impl LedgerSync {
    #[doc = "增量同步标的信息与最新行情。"]
    pub async fn sync_instrument_info() -> Result<JsonValue, JsError> {
        let rt = check_gate("sync_instrument_info").map_err(to_js_error)?;
        let write = rt.write_handle().map_err(to_js_error)?;
        let emitter: Arc<dyn SignalEmitter> = rt.emitter.clone();
        let bus = event_bus();
        let channels = SyncFetchChannels::production().map_err(to_js_error)?;
        let channels = Arc::new(tokio::sync::Mutex::new(channels));
        let session_write = write.clone();
        finish_json(
            write_entry_segmented_async(
                "sync_instrument_info",
                write,
                Some(emitter.as_ref()),
                WriteOp::SyncInstrumentInfo,
                async move {
                    let session = FacadeWriteSession::new(session_write, "sync_instrument_info");
                    let mut progress = |update| bus.emit_progress(update);
                    let mut channels = channels.lock().await;
                    let mut witness = WriteWitness::default();
                    do_incremental_sync_channels(
                        &session,
                        &mut channels,
                        &mut progress,
                        &mut witness,
                    )
                    .await
                    .map(|result| {
                        let evidence = WriteEvidence::PriceWritten(witness.any_written());
                        Outcome::Evidenced(result, evidence)
                    })
                    .map_err(|error| SegmentedFailure {
                        error,
                        evidence: WriteEvidence::PriceWritten(witness.any_written()),
                    })
                },
            )
            .await,
        )
    }

    #[doc = "同步汇率数据。"]
    pub async fn sync_exchange_rates() -> Result<JsonValue, JsError> {
        let rt = check_gate("sync_exchange_rates").map_err(to_js_error)?;
        let write = rt.write_handle().map_err(to_js_error)?;
        let bus = event_bus();
        let session = FacadeWriteSession::new(write, "sync_exchange_rates");
        let mut channels = FxSyncChannels::production().map_err(to_js_error)?;
        let mut progress = |update| bus.emit_fx_progress(update);
        finish_json(
            sync_fx_rates_guarded(&FX_SYNC_GATE, &session, &mut channels, &mut progress).await,
        )
    }
}
