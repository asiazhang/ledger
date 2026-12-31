import { Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import { t } from "nsh/i18n";
import { AppDialog, ModalCard } from "../../components";
import { isPhoneTier } from "../../state/responsive";

export function SearchGuideModal(props: { open: () => boolean; onClose: () => void }) {
  const fields: { key: string; dotClass: string }[] = [
    { key: "note", dotClass: "bg-primary" },
    { key: "item", dotClass: "bg-success" },
    { key: "account", dotClass: "bg-info" },
    { key: "category", dotClass: "bg-warning" },
    { key: "merchant", dotClass: "bg-chart-3" },
    { key: "instrument", dotClass: "bg-destructive" },
    { key: "orderNo", dotClass: "bg-muted-foreground" },
  ];

  return (
    <AppDialog
      name="search-guide"
      testID="search-guide-modal"
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <ModalCard testID="search-guide-modal-card" width={540}>
        <View class="shrink-0 px-5 py-3.5 border-b border-border flex-row items-center justify-between">
          <Text class="text-[16px] font-semibold text-card-foreground">
            {t("search.guide.title")}
          </Text>
          <Button
            class="w-8 h-8 rounded-[6px] items-center justify-center hover:bg-accent"
            onPress={props.onClose}
          >
            <Text class="text-[16px] text-muted-foreground">×</Text>
          </Button>
        </View>

        <Scroll class={isPhoneTier() ? "flex-1 min-h-0 px-4 py-3.5" : "max-h-[540px] px-5 py-4"}>
          <View class="gap-3.5 pb-2">
            <View
              testID="search-guide-syntax"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-3"
            >
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-[13px] font-semibold text-foreground flex-1 min-w-0">
                  {t("search.guide.syntaxTitle")}
                </Text>
                <View class="px-2 h-5 rounded-full bg-secondary flex-row items-center shrink-0">
                  <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                    {t("search.guide.exampleTag")}
                  </Text>
                </View>
              </View>

              <View class="rounded-[8px] bg-primary/10 px-3 py-2.5 gap-2">
                <View class="flex-row flex-wrap items-center gap-1.5">
                  <View class="rounded-[6px] border border-primary/35 bg-card px-2 py-0.5">
                    <Text class="text-[11px] font-semibold text-primary">
                      {t("search.guide.termA")}
                    </Text>
                  </View>
                  <Text class="text-[11px] font-semibold text-muted-foreground">+</Text>
                  <View class="rounded-[6px] border border-primary/35 bg-card px-2 py-0.5">
                    <Text class="text-[11px] font-semibold text-primary">
                      {t("search.guide.termB")}
                    </Text>
                  </View>
                  <Text class="text-[11px] text-muted-foreground">→</Text>
                  <Text class="text-[11px] font-medium text-foreground">
                    {t("search.guide.andResult")}
                  </Text>
                </View>
                <Text class="text-[10px] text-muted-foreground leading-[14px]">
                  {t("search.guide.andHint")}
                </Text>
              </View>

              <View class="rounded-[8px] bg-info/10 px-3 py-2.5 gap-2">
                <View class="flex-row flex-wrap items-center gap-2">
                  <View class="flex-row items-center gap-1">
                    <View class="rounded-[5px] bg-card border border-info/30 px-1.5 py-0.5">
                      <Text class="text-[11px] font-semibold text-info tabular-nums">
                        {t("search.guide.pinyinEx1Code")}
                      </Text>
                    </View>
                    <Text class="text-[10px] text-muted-foreground">→</Text>
                    <Text class="text-[11px] text-foreground">
                      {t("search.guide.pinyinEx1Name")}
                    </Text>
                  </View>
                  <View class="flex-row items-center gap-1">
                    <View class="rounded-[5px] bg-card border border-info/30 px-1.5 py-0.5">
                      <Text class="text-[11px] font-semibold text-info tabular-nums">
                        {t("search.guide.pinyinEx2Code")}
                      </Text>
                    </View>
                    <Text class="text-[10px] text-muted-foreground">→</Text>
                    <Text class="text-[11px] text-foreground">
                      {t("search.guide.pinyinEx2Name")}
                    </Text>
                  </View>
                </View>
                <Text class="text-[10px] text-muted-foreground leading-[14px]">
                  {t("search.guide.pinyinHint")}
                </Text>
              </View>
            </View>

            <View
              testID="search-guide-fields"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
            >
              <Text class="text-[13px] font-semibold text-foreground">
                {t("search.guide.fieldsTitle")}
              </Text>
              <View class="flex-row flex-wrap gap-1.5">
                {fields.map((f) => (
                  <View class="rounded-[8px] border border-border/75 bg-card px-2.5 py-1.5 flex-row items-center gap-1.5">
                    <View class={`w-2 h-2 rounded-full shrink-0 ${f.dotClass}`} />
                    <Text class="text-[11px] text-foreground whitespace-nowrap">
                      {t(`search.guide.field.${f.key}` as any)}
                    </Text>
                  </View>
                ))}
              </View>
              <Text class="text-[10px] text-muted-foreground leading-[14px]">
                {t("search.guide.fieldsHint")}
              </Text>
            </View>

            <View
              testID="search-guide-filters"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
            >
              <Text class="text-[13px] font-semibold text-foreground">
                {t("search.guide.filtersTitle")}
              </Text>
              <View class="flex-row gap-2.5">
                <View class="flex-1 min-w-0 rounded-[8px] bg-muted/60 px-2.5 py-2 gap-0.5">
                  <Text class="text-[11px] font-semibold text-foreground">
                    {t("search.guide.amountTitle")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("search.guide.amountDesc")}
                  </Text>
                </View>
                <View class="flex-1 min-w-0 rounded-[8px] bg-muted/60 px-2.5 py-2 gap-0.5">
                  <Text class="text-[11px] font-semibold text-foreground">
                    {t("search.guide.dateTitle")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("search.guide.dateDesc")}
                  </Text>
                </View>
              </View>
              <View class="rounded-[8px] border border-success/30 bg-success/10 px-3 py-2 flex-row flex-wrap items-center justify-between gap-2">
                <Text class="text-[11px] font-semibold text-success">
                  {t("search.guide.summaryTitle")}
                </Text>
                <Text class="text-[10px] text-muted-foreground">
                  {t("search.guide.summaryDesc")}
                </Text>
              </View>
            </View>

            <View
              testID="search-guide-shortcuts"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
            >
              <Text class="text-[13px] font-semibold text-foreground">
                {t("search.guide.shortcutsTitle")}
              </Text>
              <View class="flex-row gap-2.5">
                <View class="flex-1 min-w-0 rounded-[8px] border border-primary/30 bg-primary/10 px-2.5 py-2 gap-1">
                  <Text class="text-[11px] font-semibold text-primary">
                    {t("search.guide.desktopTitle")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("search.guide.desktopDesc")}
                  </Text>
                </View>
                <View class="flex-1 min-w-0 rounded-[8px] border border-border/70 bg-muted/45 px-2.5 py-2 gap-1">
                  <Text class="text-[11px] font-semibold text-foreground">
                    {t("search.guide.mobileTitle")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("search.guide.mobileDesc")}
                  </Text>
                </View>
              </View>
            </View>
          </View>
        </Scroll>
      </ModalCard>
    </AppDialog>
  );
}
