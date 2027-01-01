use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use ledger_infra::error::Result;
use ledger_investment::QuoteMarket;

use super::bulk::BulkFetchSurfaces;
use super::csrc::{CSRC_HOSTS, confirm_money_fund_form_from};
use super::fund::fetch_fund_quote_from;
use super::fund_nav::NavPoint;
use super::http::{
    ForegroundGuard, KlineBar, PacerRegistry, build_client, shared_pacers, wait_foreground_idle,
};
use super::incremental::do_incremental_sync_with;
use super::model::{SyncInstrumentInfoResult, WriteWitness};
use super::progress::SyncProgress;
use super::session::ScopedSession;
use super::sina_fund::{SINA_FUND_BATCH_HOSTS, SINA_FUND_HISTORY_HOSTS, fetch_fund_nav_history};
use super::tencent::{TENCENT_QUOTE_HOSTS, fetch_tencent_quotes};
use super::tencent_kline;

pub type FetchFuture<T> = Pin<Box<dyn Future<Output = Result<T>> + Send>>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QuoteQuery {
    pub market: QuoteMarket,
    pub code: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QuoteItem {
    pub code: String,
    pub name: String,
    pub price_cents: Option<i64>,
    pub price_date: Option<String>,
}

pub type FetchQuotes = Box<dyn FnMut(&[QuoteQuery]) -> FetchFuture<Vec<QuoteItem>> + Send>;
pub type FetchKline = Box<dyn FnMut(&QuoteQuery, &str, &str) -> FetchFuture<Vec<KlineBar>> + Send>;
pub type FetchNavHistory =
    Box<dyn FnMut(&str, Option<&str>, Option<&str>) -> FetchFuture<Vec<NavPoint>> + Send>;
pub type FetchFundName = Box<dyn FnMut(&str) -> FetchFuture<String> + Send>;
pub type FetchMoneyFundForm = Box<dyn FnMut(&str) -> FetchFuture<bool> + Send>;

pub struct SyncFetchChannels {
    pub fetch_quotes: FetchQuotes,
    pub fetch_kline: FetchKline,
    pub fetch_nav_history: FetchNavHistory,
    pub fetch_fund_name: FetchFundName,
    pub confirm_money_fund_form: FetchMoneyFundForm,
    pub bulk: BulkFetchSurfaces,
}

#[derive(Debug, Clone, Default)]
pub(super) struct SyncFetchHosts {
    pub(super) quote: Vec<String>,
    pub(super) kline: Vec<String>,
    pub(super) fund_batch: Vec<String>,
    pub(super) fund_history: Vec<String>,
    pub(super) disclosure: Vec<String>,
}

impl SyncFetchChannels {
    pub fn production() -> Result<Self> {
        Self::production_lane(Lane::Foreground, production_hosts())
    }

    pub fn production_backfill() -> Result<Self> {
        Self::production_lane(Lane::Backfill, production_hosts())
    }

    pub(super) fn production_lane(lane: Lane, hosts: SyncFetchHosts) -> Result<Self> {
        Self::production_lane_on_pacers(lane, hosts, shared_pacers())
    }

    pub(super) fn production_lane_on_pacers(
        lane: Lane,
        hosts: SyncFetchHosts,
        pacers: Arc<PacerRegistry>,
    ) -> Result<Self> {
        let client = build_client()?;
        Ok(Self {
            fetch_quotes: {
                let client = client.clone();
                let pacers = pacers.clone();
                let hosts = hosts.quote.clone();
                Box::new(move |queries: &[QuoteQuery]| {
                    let queries = queries.to_vec();
                    let client = client.clone();
                    let pacers = pacers.clone();
                    let hosts = hosts.clone();
                    Box::pin(async move {
                        let _foreground = lane.before_request().await;
                        let hosts: Vec<&str> = hosts.iter().map(String::as_str).collect();
                        let quotes =
                            fetch_tencent_quotes(&client, &pacers, &hosts, &queries).await?;
                        Ok(quotes.into_iter().map(|q| q.into_quote_item()).collect())
                    })
                })
            },
            fetch_kline: {
                let client = client.clone();
                let pacers = pacers.clone();
                let hosts = hosts.kline.clone();
                Box::new(move |query: &QuoteQuery, beg: &str, end: &str| {
                    let symbol = tencent_kline::kline_symbol(query);
                    let client = client.clone();
                    let pacers = pacers.clone();
                    let hosts = hosts.clone();
                    let beg = beg.to_string();
                    let end = end.to_string();
                    let count = tencent_kline::kline_count_for_window(&beg, &end);
                    Box::pin(async move {
                        let _foreground = lane.before_request().await;
                        let hosts: Vec<&str> = hosts.iter().map(String::as_str).collect();
                        tencent_kline::fetch_tencent_week_kline(
                            &client, &pacers, &hosts, &symbol, &beg, &end, count,
                        )
                        .await
                    })
                })
            },
            fetch_nav_history: {
                let client = client.clone();
                let pacers = pacers.clone();
                let hosts = hosts.fund_history.clone();
                Box::new(
                    move |code: &str, datefrom: Option<&str>, dateto: Option<&str>| {
                        let code = code.to_string();
                        let datefrom = datefrom.map(str::to_string);
                        let dateto = dateto.map(str::to_string);
                        let client = client.clone();
                        let pacers = pacers.clone();
                        let hosts = hosts.clone();
                        Box::pin(async move {
                            let _foreground = lane.before_request().await;
                            let hosts: Vec<&str> = hosts.iter().map(String::as_str).collect();
                            fetch_fund_nav_history(
                                &client,
                                &pacers,
                                &hosts,
                                &code,
                                datefrom.as_deref(),
                                dateto.as_deref(),
                            )
                            .await
                        })
                    },
                )
            },
            fetch_fund_name: {
                let client = client.clone();
                let pacers = pacers.clone();
                let batch_hosts = hosts.fund_batch.clone();
                let disclosure_hosts = hosts.disclosure.clone();
                Box::new(move |code: &str| {
                    let code = code.to_string();
                    let client = client.clone();
                    let pacers = pacers.clone();
                    let batch_hosts = batch_hosts.clone();
                    let disclosure_hosts = disclosure_hosts.clone();
                    Box::pin(async move {
                        let _foreground = lane.before_request().await;
                        let batch: Vec<&str> = batch_hosts.iter().map(String::as_str).collect();
                        let disclosure: Vec<&str> =
                            disclosure_hosts.iter().map(String::as_str).collect();
                        fetch_fund_quote_from(&client, &pacers, &code, &batch, &disclosure)
                            .await
                            .map(|quote| quote.name)
                    })
                })
            },
            confirm_money_fund_form: {
                let client = client.clone();
                let pacers = pacers.clone();
                let disclosure_hosts = hosts.disclosure.clone();
                Box::new(move |code: &str| {
                    let code = code.to_string();
                    let client = client.clone();
                    let pacers = pacers.clone();
                    let disclosure_hosts = disclosure_hosts.clone();
                    Box::pin(async move {
                        let _foreground = lane.before_request().await;
                        let disclosure: Vec<&str> =
                            disclosure_hosts.iter().map(String::as_str).collect();
                        confirm_money_fund_form_from(&client, &pacers, &code, &disclosure).await
                    })
                })
            },
            bulk: BulkFetchSurfaces::production(&client, pacers, hosts.fund_batch.clone()),
        })
    }
}

fn production_hosts() -> SyncFetchHosts {
    SyncFetchHosts {
        quote: TENCENT_QUOTE_HOSTS
            .iter()
            .map(|host| host.to_string())
            .collect(),
        kline: tencent_kline::TENCENT_KLINE_HOSTS
            .iter()
            .map(|host| host.to_string())
            .collect(),
        fund_batch: SINA_FUND_BATCH_HOSTS
            .iter()
            .map(|host| host.to_string())
            .collect(),
        fund_history: SINA_FUND_HISTORY_HOSTS
            .iter()
            .map(|host| host.to_string())
            .collect(),
        disclosure: CSRC_HOSTS.iter().map(|host| host.to_string()).collect(),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Lane {
    Foreground,
    Backfill,
}

impl Lane {
    async fn before_request(&self) -> Option<ForegroundGuard> {
        match self {
            Lane::Foreground => Some(ForegroundGuard::enter()),
            Lane::Backfill => {
                wait_foreground_idle().await;
                None
            }
        }
    }
}

pub async fn do_incremental_sync_channels<Q, P>(
    session: &Q,
    channels: &mut SyncFetchChannels,
    progress: &mut P,
    witness: &mut WriteWitness,
) -> Result<SyncInstrumentInfoResult>
where
    Q: ScopedSession,
    P: FnMut(SyncProgress) + Send,
{
    do_incremental_sync_with(
        session,
        &mut channels.fetch_quotes,
        &mut channels.fetch_nav_history,
        &mut channels.fetch_fund_name,
        &mut channels.confirm_money_fund_form,
        &mut channels.bulk,
        progress,
        witness,
    )
    .await
}
