import type {
  ExchangeRate,
  ExchangeRateInput,
  ExchangeRateSyncReport,
  ManualPriceInput,
  ManualPriceResult,
  MarketPrice,
  MarketPriceInput,
} from "@ledger/types";
import { invoke } from "./invoke";

export const fxPricesApi = {
  listExchangeRates: () => invoke<ExchangeRate[]>("list_exchange_rates"),
  createExchangeRate: (input: ExchangeRateInput) =>
    invoke<string>("create_exchange_rate", { input }),
  syncExchangeRates: () => invoke<ExchangeRateSyncReport>("sync_exchange_rates"),

  listMarketPrices: () => invoke<MarketPrice[]>("list_market_prices"),
  createMarketPrice: (input: MarketPriceInput) => invoke<string>("create_market_price", { input }),
  recordManualPrice: (input: ManualPriceInput) =>
    invoke<ManualPriceResult>("record_manual_price", { input }),
};
