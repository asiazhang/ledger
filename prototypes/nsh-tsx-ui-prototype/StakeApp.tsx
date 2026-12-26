import { colorScheme, mount, setColorScheme, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { TransactionsStakeView } from "./TransactionsStakeView";

function StakeApp() {
  const dark = signal(colorScheme() === "dark");
  return (
    <View class="flex-1 bg-background px-5 py-4 gap-3">
      <View class="flex-row items-center justify-between gap-3">
        <View class="flex-row items-center gap-2.5">
          <View class="w-2.5 h-2.5 rounded-full bg-primary" />
          <Text class="text-[15px] font-semibold text-foreground">
            Ledger 交易列表立桩（#2638 · 500k HTTP API）
          </Text>
        </View>
        <Button
          testID="theme-toggle-btn"
          class="rounded-[7px] border border-border/80 bg-card px-2.5 h-8 items-center justify-center hover:bg-accent"
          onPress={() => {
            const next = dark() ? "light" : "dark";
            dark.set(next === "dark");
            setColorScheme(next);
          }}
        >
          <Text class="text-[12px] text-foreground">{dark() ? "☀ 浅色" : "☾ 深色"}</Text>
        </Button>
      </View>
      <TransactionsStakeView />
    </View>
  );
}

mount(StakeApp);
