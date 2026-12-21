export function accountDrilldownRoute(account: { id: string; type: string }) {
  return account.type === "investment"
    ? { name: "investments", query: { tab: "detail", account: account.id } }
    : { name: "transactions", query: { account: account.id } };
}
