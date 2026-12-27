import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { BudgetView } from "../budget/BudgetView";
import { CrossBookSummaryView } from "../crossBook/CrossBookSummaryView";
import { DashboardView } from "../dashboard/DashboardView";
import { InvestmentsView } from "../investments/InvestmentsView";
import { SavingsGoalsView } from "../savingsGoals/SavingsGoalsView";
import { categoryManagerOpen } from "../state/coreDomain";
import type { RouteName } from "../state/router";
import { AccountsView } from "../views/accounts/AccountsView";
import { CategoryManagerDialog } from "../views/categories/CategoryManager";
import { MerchantManager } from "../views/merchants/MerchantManager";
import { SearchView } from "../views/search/SearchView";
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
        if (name === "investments") return <InvestmentsView />;
        if (name === "cross-book-summary") return <CrossBookSummaryView />;
        if (name === "budget") return <BudgetView />;
        if (name === "savingsGoals") return <SavingsGoalsView />;
        return (
          <View class="flex-1 min-h-0 gap-3">
            <If when={name === "settings" && !props.embedded}>
              <View class="flex-row items-center gap-2">
                <Button
                  testID="settings-open-categories-btn"
                  class="h-8 px-3 rounded-[8px] border border-border bg-card hover:bg-accent"
                  onPress={() => {
                    categoryManagerOpen.set(true);
                  }}
                >
                  <Text class="text-[12px] text-foreground">分类管理</Text>
                </Button>
                <CategoryManagerDialog
                  open={categoryManagerOpen}
                  onOpenChange={(next) => {
                    categoryManagerOpen.set(next);
                  }}
                />
              </View>
            </If>
            <ViewPlaceholder routeName={name} embedded={props.embedded} />
          </View>
        );
      }}
    </View>
  );
}
