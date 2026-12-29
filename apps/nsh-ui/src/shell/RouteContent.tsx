import { computed, View } from "nsh";
import { BudgetView } from "../budget/BudgetView";
import { CrossBookSummaryView } from "../cross-book/CrossBookSummaryView";
import { DashboardView } from "../dashboard/DashboardView";
import { InvestmentsView } from "../investment/InvestmentsView";
import { SavingsGoalsView } from "../savings-goal/SavingsGoalsView";
import type { RouteName } from "../state/router";
import { AccountsView } from "../views/accounts/AccountsView";
import { AiPromptView } from "../views/ai/AiPromptView";
import { ItemsView } from "../views/item/ItemsView";
import { LoanDetailView } from "../views/loan/LoanDetailView";
import { LoansView } from "../views/loan/LoansView";
import { MerchantManager } from "../views/merchants/MerchantManager";
import { PensionSetupView } from "../views/pension/PensionSetupView";
import { PensionView } from "../views/pension/PensionView";
import { PhysicalAssetsView } from "../views/physical-asset/PhysicalAssetsView";
import { InsurerManager } from "../views/policy/InsurerManager";
import { PoliciesView } from "../views/policy/PoliciesView";
import { ScheduledView } from "../views/scheduled/ScheduledView";
import { SearchView } from "../views/search/SearchView";
import { SettingsView } from "../views/settings/SettingsView";
import { TransactionsView } from "../views/transaction/TransactionsView";
import { ViewPlaceholder } from "./ViewPlaceholder";

export function RouteContent(props: { routeName: () => RouteName; embedded?: boolean }) {
  const routeName = computed(() => props.routeName());
  return (
    <View class="flex-1 min-h-0">
      {() => {
        const name = routeName();
        if (name === "dashboard") return <DashboardView />;
        if (name === "transactions") return <TransactionsView />;
        if (name === "search") return <SearchView />;
        if (name === "accounts") return <AccountsView />;
        if (name === "merchants") return <MerchantManager />;
        if (name === "investments") return <InvestmentsView embedded={props.embedded} />;
        if (name === "cross-book-summary") return <CrossBookSummaryView />;
        if (name === "budget") return <BudgetView />;
        if (name === "savingsGoals") return <SavingsGoalsView />;
        if (name === "subscriptions") {
          return <ScheduledView kind="subscription" embedded={props.embedded} />;
        }
        if (name === "installments") {
          return <ScheduledView kind="installment" embedded={props.embedded} />;
        }
        if (name === "transfers") {
          return <ScheduledView kind="scheduled_transfer" embedded={props.embedded} />;
        }
        if (name === "loans") return <LoansView />;
        if (name === "loanDetail") return <LoanDetailView />;
        if (name === "policies") return <PoliciesView />;
        if (name === "insurers") return <InsurerManager />;
        if (name === "physicalAssets") return <PhysicalAssetsView />;
        if (name === "items") return <ItemsView />;
        if (name === "pension") return <PensionView />;
        if (name === "pensionSetup") return <PensionSetupView />;
        if (name === "ai") return <AiPromptView />;
        if (name === "settings") return <SettingsView />;
        return <ViewPlaceholder routeName={name} embedded={props.embedded} />;
      }}
    </View>
  );
}
