import type {
  CrossBookInvestmentSummary,
  DashboardOverview,
  FinancialFreedomOverview,
} from "@ledger/types";
import { invoke } from "./invoke";

export const dashboardApi = {
  dashboardOverview: () => invoke<DashboardOverview>("dashboard_overview"),
  financialFreedom: () => invoke<FinancialFreedomOverview>("financial_freedom"),
  crossBookInvestmentSummary: () =>
    invoke<CrossBookInvestmentSummary>("cross_book_investment_summary"),
};
