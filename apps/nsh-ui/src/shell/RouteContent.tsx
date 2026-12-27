import { View } from "nsh";
import { DashboardView } from "../dashboard/DashboardView";
import type { RouteName } from "../state/router";
import { AccountsView } from "../views/accounts/AccountsView";
import { AiPromptView } from "../views/ai/AiPromptView";
import { ItemsView } from "../views/items/ItemsView";
import { LoanDetailView } from "../views/loans/LoanDetailView";
import { LoansView } from "../views/loans/LoansView";
import { MerchantManager } from "../views/merchants/MerchantManager";
import { PensionSetupView } from "../views/pension/PensionSetupView";
import { PensionView } from "../views/pension/PensionView";
import { PhysicalAssetsView } from "../views/physical-assets/PhysicalAssetsView";
import { InsurerManager } from "../views/policies/InsurerManager";
import { PoliciesView } from "../views/policies/PoliciesView";
import { ScheduledView } from "../views/scheduled/ScheduledView";
import { SearchView } from "../views/search/SearchView";
import { SettingsView } from "../views/settings/SettingsView";
import { TransactionsView } from "../views/transactions/TransactionsView";
import { ViewPlaceholder } from "./ViewPlaceholder";

export function RouteContent(props: { routeName: () => RouteName; embedded?: boolean }) {
  return (
    <View class="flex-1 min-h-0">
      {() => {
        const name = props.routeName();
        if (name === "dashboard") return <DashboardView />;
        if (name === "transactions") return <TransactionsView />;
        if (name === "search") return <SearchView />;
        if (name === "accounts") return <AccountsView />;
        if (name === "merchants") return <MerchantManager />;
        if (name === "scheduled") return <ScheduledView embedded={props.embedded} />;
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
