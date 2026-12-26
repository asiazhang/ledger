// PROTOTYPE（#2637 NSH TSX 控件与 Naive UI 同等效果研究，不进生产）：
// 运行：nsh run prototypes/nsh-tsx-ui-prototype
// 测试：nsh test prototypes/nsh-tsx-ui-prototype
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
import { hasOpenOverlay, openOverlayNames } from "./overlayRegistry";
import { PensionSection } from "./PensionSection";

type TabId = "controls" | "pension";

function App() {
  const dark = signal(colorScheme() === "dark");
  const activeTab = signal<TabId>("controls");
  const shortcutCount = signal(0);
  const lastAction = signal("就绪（可按单键 n 测试全局快捷键抑制）");

  // Mock global bare-key shortcut `n` ("new transaction") gated by OverlaySuppressionRegistry.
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
          <View class="w-full max-w-[980px] gap-4">
            {/* Top Bar */}
            <View class="flex-row items-center justify-between gap-3">
              <View class="gap-0.5">
                <Text class="text-xl font-semibold text-foreground">NSH TSX 控件对标研究</Text>
                <Text class="text-xs text-muted-foreground">
                  #2637 · Ledger 设计令牌（light/dark）· nsh/base 行为层 + 自建 look 皮肤层
                </Text>
              </View>

              <View class="flex-row items-center gap-2">
                <View class="flex-row rounded-lg border border-border bg-card p-0.5">
                  <View
                    role="button"
                    class={`rounded-md px-3 h-8 items-center justify-center ${
                      activeTab() === "controls" ? "bg-primary" : "hover:bg-accent"
                    }`}
                    onPress={() => activeTab.set("controls")}
                  >
                    <Text
                      class={`text-xs ${
                        activeTab() === "controls"
                          ? "text-primary-foreground font-medium"
                          : "text-foreground"
                      }`}
                    >
                      控件对标 (#2637)
                    </Text>
                  </View>
                  <View
                    role="button"
                    class={`rounded-md px-3 h-8 items-center justify-center ${
                      activeTab() === "pension" ? "bg-primary" : "hover:bg-accent"
                    }`}
                    onPress={() => activeTab.set("pension")}
                  >
                    <Text
                      class={`text-xs ${
                        activeTab() === "pension"
                          ? "text-primary-foreground font-medium"
                          : "text-foreground"
                      }`}
                    >
                      养老总览 (#2616)
                    </Text>
                  </View>
                </View>

                <Button
                  class="rounded-lg border border-input bg-card px-3 h-9 items-center justify-center hover:bg-accent"
                  onPress={() => {
                    const next = dark() ? "light" : "dark";
                    dark.set(next === "dark");
                    setColorScheme(next);
                  }}
                >
                  <Text class="text-sm text-foreground">{dark() ? "☀ 浅色" : "☾ 深色"}</Text>
                </Button>
              </View>
            </View>

            {() =>
              activeTab() === "controls" ? (
                <ControlsShowcase
                  shortcutCount={shortcutCount}
                  lastAction={lastAction}
                  onAction={(msg) => lastAction.set(msg)}
                />
              ) : (
                <PensionSection />
              )
            }
          </View>
        </View>
      </Scroll>
    </View>
  );
}

mount(App);
