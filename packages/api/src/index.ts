import { appUpdateApi } from "./app-update";
import { backupApi } from "./backup";
import { booksApi } from "./books";
import { budgetApi } from "./budget";
import { dashboardApi } from "./dashboard";
import { dataLocationApi } from "./data-location";
import { encryptionApi } from "./encryption";
import { fxPricesApi } from "./fx-prices";
import { investmentApi } from "./investment";
import { itemApi } from "./item";
import { ledgerApi } from "./ledger";
import { loanApi } from "./loan";
import { pensionApi } from "./pension";
import { physicalAssetApi } from "./physical-asset";
import { policyApi } from "./policy";
import { reportsApi } from "./reports";
import { savingsGoalApi } from "./savings-goal";
import { scheduledApi } from "./scheduled";
import { settingsApi } from "./settings";
import { syncApi } from "./sync";
import { transactionsApi } from "./transactions";

export { busyVisible } from "./globalBusy";

export const api = {
  ...ledgerApi,
  ...transactionsApi,
  ...budgetApi,
  ...dashboardApi,
  ...reportsApi,
  ...investmentApi,
  ...fxPricesApi,
  ...itemApi,
  ...policyApi,
  ...physicalAssetApi,
  ...loanApi,
  ...savingsGoalApi,
  ...pensionApi,
  ...scheduledApi,
  ...backupApi,
  ...dataLocationApi,
  ...booksApi,
  ...encryptionApi,
  ...appUpdateApi,
  ...settingsApi,
  ...syncApi,
};
