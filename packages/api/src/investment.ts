import type {
  AddFundResult,
  AddInstrumentChannel,
  AddStockInstrumentResult,
  CumulativePnlNativeTotal,
  CurrencyCumulativePnl,
  Holding,
  InstrumentInput,
  InstrumentListFilter,
  InstrumentListResult,
  InvestmentOverview,
  InvestmentTransactionListFilter,
  InvestmentTransactionListResult,
  MarketType,
  MoneyWeightedReturnSummary,
  MwrRange,
  PnlFilter,
  PortfolioValueTrend,
  PriceStaleness,
  RealizedPnlSummary,
  SyncInstrumentInfoResult,
  TransactionConvert,
  TransactionSplit,
  TransactionTrade,
  TrendRange,
} from "@ledger/types";
import { invoke } from "./invoke";

export const investmentApi = {
  listInstruments: (filter?: InstrumentListFilter | null) =>
    invoke<InstrumentListResult>("list_instruments", { filter: filter ?? null }),
  getTransactionTrade: (id: string) => invoke<TransactionTrade>("get_transaction_trade", { id }),
  getTransactionConvert: (id: string) =>
    invoke<TransactionConvert>("get_transaction_convert", { id }),
  getTransactionSplit: (id: string) => invoke<TransactionSplit>("get_transaction_split", { id }),
  createInstrument: (input: InstrumentInput) => invoke<string>("create_instrument", { input }),
  deleteInstrument: (id: string) => invoke<void>("delete_instrument", { id }),
  updateInstrumentManual: (id: string, name: string, market: MarketType) =>
    invoke<void>("update_instrument_manual", { id, name, market }),
  addFundByCode: (code: string) => invoke<AddFundResult>("add_fund_by_code", { code }),
  addInstrumentByCode: (market: AddInstrumentChannel, code: string) =>
    invoke<AddStockInstrumentResult>("add_instrument_by_code", { market, code }),

  listHoldings: () => invoke<Holding[]>("list_holdings"),
  investmentOverview: () => invoke<InvestmentOverview>("investment_overview"),
  listInvestmentTransactions: (filter?: InvestmentTransactionListFilter | null) =>
    invoke<InvestmentTransactionListResult>("list_investment_transactions", {
      filter: filter ?? null,
    }),
  instrumentPriceStaleness: () => invoke<PriceStaleness>("instrument_price_staleness"),
  portfolioValueTrend: (filter?: TrendRange | null) =>
    invoke<PortfolioValueTrend>("portfolio_value_trend", { filter: filter ?? null }),
  realizedPnlSummary: (filter?: PnlFilter) =>
    invoke<RealizedPnlSummary>("realized_pnl_summary", { filter: filter ?? null }),
  cumulativePnlSummary: () => invoke<CurrencyCumulativePnl[]>("cumulative_pnl_summary"),
  cumulativePnlNativeTotal: () => invoke<CumulativePnlNativeTotal>("cumulative_pnl_native_total"),
  moneyWeightedReturnSummary: (range?: MwrRange | null) =>
    invoke<MoneyWeightedReturnSummary>("money_weighted_return_summary", {
      range: range ?? null,
    }),
  syncInstrumentInfo: () => invoke<SyncInstrumentInfoResult>("sync_instrument_info"),
};
