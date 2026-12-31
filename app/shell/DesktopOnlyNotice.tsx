import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { t } from "nsh/i18n";
import { navigate, pageTitle, viewLabel } from "../state/router";

export function DesktopOnlyNotice() {
  return (
    <View testID="mobile-desktop-only-notice" class="flex-1 items-center justify-center p-6">
      <View class="w-full max-w-[360px] rounded-[12px] border border-border bg-card p-5 gap-3 items-center">
        <Text class="text-[16px] font-semibold text-card-foreground text-center">
          {pageTitle()}
        </Text>
        <Text class="text-[13px] leading-[1.5] text-muted-foreground text-center">
          {t("common.mobile.desktopOnlyHint")}
        </Text>
        <Button
          testID="mobile-desktop-only-back"
          class="h-12 px-5 rounded-[8px] bg-primary items-center justify-center"
          onPress={() => {
            navigate("dashboard");
          }}
        >
          <Text class="text-[14px] font-medium text-primary-foreground">
            {viewLabel("dashboard")}
          </Text>
        </Button>
      </View>
    </View>
  );
}
