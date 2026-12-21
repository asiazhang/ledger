export function isInvestmentAccount(account: { type: string }): boolean {
  return account.type === "investment";
}

export function accountDrilldownRoute(account: { id: string; type: string }) {
  return isInvestmentAccount(account)
    ? { name: "investments", query: { tab: "detail", account: account.id } }
    : { name: "transactions", query: { account: account.id } };
}
