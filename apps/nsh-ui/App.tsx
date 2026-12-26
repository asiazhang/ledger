import { mount, setColorScheme, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Window } from "nsh/desktop";
import { NativeBridge } from "ledger-native";
import { errorMessage } from "./errors";
import { currentLocale, setLocale, t } from "./i18n";
import { formatAmount } from "./money";
import { isDarkColorScheme } from "./theme";
import type { Currency } from "./types";

const SAMPLE_CNY: Currency = {
  code: "CNY",
  name: "人民币",
  symbol: "¥",
  decimal_places: 2,
};

export function App() {
  const isDark = () => isDarkColorScheme();
  const bridgeStatus = signal<string>("pending");
  const bridgeMeta = `${NativeBridge.crateName()}@${NativeBridge.version()}`;

  void NativeBridge.ping("ready")
    .then((reply) => {
      bridgeStatus.set(reply);
    })
    .catch((err) => {
      bridgeStatus.set(errorMessage(err));
    });

  return (
    <View class="flex-1 bg-background p-6 items-center justify-center gap-4">
      <View class="w-full max-w-[520px] rounded-[12px] border border-border bg-card p-5 gap-3">
        <View class="flex-row items-center justify-between gap-2">
          <View class="flex-row items-center gap-2">
            <View class="w-2.5 h-2.5 rounded-full bg-primary" />
            <Text class="text-[16px] font-semibold text-card-foreground">Ledger</Text>
          </View>
          <View class="flex-row items-center gap-2">
            <Button
              testID="locale-toggle-btn"
              class="rounded-[8px] border border-border bg-secondary px-2.5 h-8 items-center justify-center"
              onPress={() => {
                setLocale(currentLocale() === "zh-CN" ? "en-US" : "zh-CN");
              }}
            >
              <Text class="text-[12px] text-secondary-foreground">
                {currentLocale() === "zh-CN" ? "English" : "中文"}
              </Text>
            </Button>
            <Button
              testID="theme-toggle-btn"
              class="rounded-[8px] border border-border bg-secondary px-2.5 h-8 items-center justify-center"
              onPress={() => {
                setColorScheme(isDark() ? "light" : "dark");
              }}
            >
              <Text class="text-[12px] text-secondary-foreground">
                {isDark() ? "Light" : "Dark"}
              </Text>
            </Button>
          </View>
        </View>

        <View class="gap-1.5">
          <Text testID="nav-overview" class="text-[14px] text-foreground">
            {t("common.nav.dashboard")}
          </Text>
          <Text testID="sample-amount" class="text-[22px] font-semibold text-primary">
            {formatAmount(12850, SAMPLE_CNY)}
          </Text>
          <Text testID="bridge-meta" class="text-[12px] text-muted-foreground">
            {bridgeMeta}
          </Text>
          <Text testID="bridge-status" class="text-[12px] text-muted-foreground">
            {bridgeStatus()}
          </Text>
        </View>
      </View>
    </View>
  );
}

mount(() => <Window id="main">{App}</Window>);
