import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { setThemePreference, themePreference } from "../../state/appStore";
import { isMobileTier } from "../../state/responsive";
import { THEME_PRESETS, type ThemePaletteTokens, type ThemePresetDefinition } from "../../theme";
import { vt as t } from "../viewText";

function MiniThemeSketch(props: { tokens: ThemePaletteTokens }) {
  return (
    <View
      class="flex-1 flex-row overflow-hidden"
      style={{ backgroundColor: props.tokens.background }}
    >
      <View
        class="w-[22px] h-full px-1 py-1.5 gap-1"
        style={{
          backgroundColor: props.tokens.card,
          borderRightWidth: 1,
          borderRightColor: props.tokens.border,
        }}
      >
        <View
          class="h-[3px] w-full rounded-full opacity-60"
          style={{ backgroundColor: props.tokens["muted-foreground"] }}
        />
        <View
          class="h-[3px] w-[65%] rounded-full opacity-60"
          style={{ backgroundColor: props.tokens["muted-foreground"] }}
        />
        <View
          class="h-[3px] w-[80%] rounded-full opacity-60"
          style={{ backgroundColor: props.tokens["muted-foreground"] }}
        />
      </View>
      <View class="flex-1 p-1.5 gap-1">
        <View
          class="h-[4px] w-[55%] rounded-full"
          style={{ backgroundColor: props.tokens.foreground }}
        />
        <View
          class="h-[3px] w-[90%] rounded-full opacity-60"
          style={{ backgroundColor: props.tokens["muted-foreground"] }}
        />
        <View
          class="h-[3px] w-[65%] rounded-full opacity-60"
          style={{ backgroundColor: props.tokens["muted-foreground"] }}
        />
        <View class="flex-1" />
        <View class="flex-row justify-end">
          <View
            class="h-[7px] w-[42%] rounded-full"
            style={{ backgroundColor: props.tokens.primary }}
          />
        </View>
      </View>
    </View>
  );
}

function SplitSystemSketch(props: { light: ThemePaletteTokens; dark: ThemePaletteTokens }) {
  return (
    <View class="flex-1 flex-row overflow-hidden">
      <View
        class="flex-1 flex-row overflow-hidden"
        style={{ backgroundColor: props.light.background }}
      >
        <View
          class="w-[22px] h-full px-1 py-1.5 gap-1"
          style={{
            backgroundColor: props.light.card,
            borderRightWidth: 1,
            borderRightColor: props.light.border,
          }}
        >
          <View
            class="h-[3px] w-full rounded-full opacity-60"
            style={{ backgroundColor: props.light["muted-foreground"] }}
          />
          <View
            class="h-[3px] w-[65%] rounded-full opacity-60"
            style={{ backgroundColor: props.light["muted-foreground"] }}
          />
          <View
            class="h-[3px] w-[80%] rounded-full opacity-60"
            style={{ backgroundColor: props.light["muted-foreground"] }}
          />
        </View>
        <View class="flex-1 p-1.5 gap-1">
          <View
            class="h-[4px] w-[75%] rounded-full"
            style={{ backgroundColor: props.light.foreground }}
          />
          <View
            class="h-[3px] w-[90%] rounded-full opacity-60"
            style={{ backgroundColor: props.light["muted-foreground"] }}
          />
          <View
            class="h-[3px] w-[65%] rounded-full opacity-60"
            style={{ backgroundColor: props.light["muted-foreground"] }}
          />
        </View>
      </View>
      <View class="flex-1 p-1.5 gap-1" style={{ backgroundColor: props.dark.background }}>
        <View
          class="h-[4px] w-[55%] rounded-full"
          style={{ backgroundColor: props.dark.foreground }}
        />
        <View
          class="h-[3px] w-[85%] rounded-full opacity-60"
          style={{ backgroundColor: props.dark["muted-foreground"] }}
        />
        <View
          class="h-[3px] w-[60%] rounded-full opacity-60"
          style={{ backgroundColor: props.dark["muted-foreground"] }}
        />
        <View class="flex-1" />
        <View class="flex-row justify-end">
          <View
            class="h-[7px] w-[72%] rounded-full"
            style={{ backgroundColor: props.dark.primary }}
          />
        </View>
      </View>
    </View>
  );
}

function ThemeTile(props: { preset: ThemePresetDefinition }) {
  const selected = () => themePreference() === props.preset.id;
  const label = () => t(`settings.appearance.themes.${props.preset.id}`);
  const cellClass = () => (isMobileTier() ? "w-[33.3333%] p-1" : "w-[20%] p-1");

  return (
    <View class={cellClass()}>
      <Button
        testID={`settings-theme-option-${props.preset.id}`}
        role="radio"
        accessibilityLabel={label()}
        accessibilityState={{ checked: selected() }}
        class={`w-full rounded-[8px] border-2 p-1 gap-1 ${
          selected() ? "border-primary bg-primary/5" : "border-transparent hover:bg-accent/50"
        }`}
        onPress={() => setThemePreference(props.preset.id)}
      >
        <View class="w-full h-[54px] rounded-[6px] border border-border overflow-hidden">
          <If
            when={props.preset.id === "system"}
            else={<MiniThemeSketch tokens={props.preset.dark} />}
          >
            <SplitSystemSketch light={props.preset.light} dark={props.preset.dark} />
          </If>
        </View>
        <Text
          class={`px-1 text-[12px] truncate ${
            selected() ? "font-semibold text-foreground" : "text-muted-foreground"
          }`}
        >
          {label()}
        </Text>
      </Button>
    </View>
  );
}

export function ThemePickerGrid() {
  return (
    <View testID="settings-theme-grid" class="flex-row flex-wrap -m-1">
      <Each of={THEME_PRESETS} key={(preset) => preset.id}>
        {(preset) => <ThemeTile preset={preset()} />}
      </Each>
    </View>
  );
}
