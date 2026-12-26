import {
  cleanup,
  colorScheme,
  keymap,
  mount,
  Scroll,
  setColorScheme,
  signal,
  Text,
  View,
} from "nsh";
import { Button } from "nsh/base";
import { ControlsShowcase } from "./ControlsShowcase";
import { LedgerEntryView } from "./LedgerEntryView";
import { hasOpenOverlay, openOverlayNames } from "./overlayRegistry";
import { PensionSection } from "./PensionSection";
import { TransactionsStakeView } from "./TransactionsStakeView";

type TabId = "transactions" | "redesign" | "controls" | "pension";

function App() {
  const dark = signal(colorScheme() === "dark");
  const activeTab = signal<TabId>("redesign");
  const shortcutCount = signal(0);
  const lastAction = signal("就绪（可按单键 n 测试全局快捷键抑制）");

  const unbindN = keymap.bind(
    "n",
    () => {
      if (hasOpenOverlay()) {
        lastAction.set(`快捷键 n 被抑制（栈：${openOverlayNames().join(" → ")}）`);
        return;
      }
      shortcutCount.set(shortcutCount() + 1);
      lastAction.set(`快捷键 n 已触发（第 ${shortcutCount()} 次）`);
    },
    { when: "notEditing" },
  );
  cleanup(() => unbindN());

  return (
    <View class="flex-1 bg-background">
      <Scroll class="flex-1">
        <View class="items-center px-5 py-4">
          <View class="w-full max-w-[1040px] gap-4">
            <View class="flex-row items-center justify-between gap-3">
              <View class="flex-row items-center gap-2.5">
                <View class="w-2.5 h-2.5 rounded-full bg-primary" />
                <Text class="text-[16px] font-semibold text-foreground">Ledger 原生界面原型</Text>
              </View>

              <View class="flex-row items-center gap-2">
                <View class="flex-row rounded-[7px] border border-border/80 bg-card p-0.5">
                  {(
                    [
                      { id: "transactions", label: "交易立桩 (#2638)" },
                      { id: "redesign", label: "新设计 · 记一笔" },
                      { id: "controls", label: "控件对标 (#2637)" },
                      { id: "pension", label: "养老总览 (#2616)" },
                    ] as { id: TabId; label: string }[]
                  ).map((t) => (
                    <View
                      role="button"
                      class={`rounded-[5px] px-3 h-7 items-center justify-center ${
                        activeTab() === t.id ? "bg-primary" : "hover:bg-accent"
                      }`}
                      onPress={() => activeTab.set(t.id)}
                    >
                      <Text
                        class={`text-[12px] ${
                          activeTab() === t.id
                            ? "text-primary-foreground font-medium"
                            : "text-foreground"
                        }`}
                      >
                        {t.label}
                      </Text>
                    </View>
                  ))}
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
            </View>

            {() => {
              const tab = activeTab();
              if (tab === "transactions") return <TransactionsStakeView />;
              if (tab === "redesign") return <LedgerEntryView />;
              if (tab === "controls") {
                return (
                  <ControlsShowcase
                    shortcutCount={shortcutCount}
                    lastAction={lastAction}
                    onAction={(msg) => lastAction.set(msg)}
                  />
                );
              }
              return <PensionSection />;
            }}
          </View>
        </View>
      </Scroll>
    </View>
  );
}

mount(App);
