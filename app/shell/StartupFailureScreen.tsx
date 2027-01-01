import { openUrl, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { isAvailable as isDesktopAvailable } from "nsh/desktop";
import { LedgerBook } from "../api";
import { AppDialog } from "../components/AppDialog";
import { RestoreConfirmModal } from "./RestoreConfirmModal";
import { errorMessage } from "../errors";
import { t } from "nsh/i18n";
import type { Book, BookListInfo } from "../types";
import { pickBackupFile } from "../state/desktop";
import {
  bootErrorCode,
  bootErrorDetail,
  resetAfterStartupFailure,
  restartBackendAndProbe,
  restoreFromBackupFile,
} from "../state/encryptionGate";
import { modalCardClass, modalCardStyle, touchControlHeight } from "../state/responsive";
import { toastSuccess } from "../state/toast";

const RELEASE_PAGE_URL = "https://github.com/asiazhang/ledger/releases";

export function StartupFailureScreen() {
  const confirmOpen = signal(false);
  const submitting = signal(false);
  const errorText = signal("");
  const restorePath = signal<string | null>(null);
  const restorePassphrase = signal("");
  const restoring = signal(false);
  const otherBooks = signal<Book[]>([]);
  const switchingBookId = signal<string | null>(null);

  const isSchemaDrift = () => bootErrorCode() === "boot.schema-drift";
  const isSchemaAhead = () => bootErrorCode() === "boot.schema-ahead";

  const diagnosticText = () => {
    const code = bootErrorCode();
    const detail = bootErrorDetail()?.trim() ?? "";
    if (!code && !detail) return "";
    if (code && detail) return `${code}: ${detail}`;
    return code ?? detail;
  };

  void (async () => {
    try {
      const info = (await LedgerBook.listBooks()) as BookListInfo | null;
      if (!info || info.mutable === false) return;
      const list = (info.books ?? []).filter((b) => b.id !== info.active_id);
      otherBooks.set(list);
    } catch {}
  })();

  const switchToOtherBook = async (book: Book) => {
    if (switchingBookId() !== null || submitting() || restoring()) return;
    errorText.set("");
    switchingBookId.set(book.id);
    try {
      await LedgerBook.switchBook(book.id);
      await restartBackendAndProbe();
    } catch (err) {
      errorText.set(errorMessage(err));
    } finally {
      switchingBookId.set(null);
    }
  };

  const channels = (): readonly ("upgrade" | "restore" | "reset")[] => {
    const base: readonly ("upgrade" | "restore" | "reset")[] = isSchemaAhead()
      ? ["upgrade"]
      : isSchemaDrift()
        ? ["restore", "reset"]
        : ["reset", "restore"];
    return isDesktopAvailable ? base : base.filter((ch) => ch !== "restore");
  };

  const confirmReset = async () => {
    if (submitting()) return;
    errorText.set("");
    submitting.set(true);
    try {
      const bakPath = await resetAfterStartupFailure();
      confirmOpen.set(false);
      toastSuccess(
        bakPath
          ? t("startupFailure.resetOkWithPath", { path: bakPath })
          : t("startupFailure.resetOk"),
      );
    } catch (err) {
      errorText.set(errorMessage(err));
    } finally {
      submitting.set(false);
    }
  };

  const pickRestore = async () => {
    if (!isDesktopAvailable) return;
    errorText.set("");
    try {
      const selected = await pickBackupFile(t("startupFailure.restorePickTitle"));
      if (!selected) return;
      restorePath.set(selected);
      restorePassphrase.set("");
    } catch (err) {
      errorText.set(errorMessage(err));
    }
  };

  const confirmRestore = async () => {
    const path = restorePath();
    if (!path || restoring()) return;
    restoring.set(true);
    errorText.set("");
    try {
      await restoreFromBackupFile(path, restorePassphrase() || null);
      restorePath.set(null);
      await restartBackendAndProbe();
    } catch (err) {
      errorText.set(errorMessage(err));
    } finally {
      restoring.set(false);
    }
  };

  return (
    <View
      testID="startup-failure-screen"
      class="flex-1 bg-background items-center justify-center p-6"
    >
      <Scroll class="w-full max-w-[440px]">
        <View class="w-full rounded-[12px] border border-border bg-card p-6 gap-4 shadow-lg">
          <View class="gap-1.5">
            <Text testID="failure-title" class="text-[18px] font-semibold text-card-foreground">
              {isSchemaAhead()
                ? t("startupFailure.aheadTitle")
                : isSchemaDrift()
                  ? t("startupFailure.driftTitle")
                  : t("startupFailure.title")}
            </Text>
            <Text class="text-[13px] leading-[1.55] text-muted-foreground">
              {isSchemaAhead()
                ? t("startupFailure.aheadHint")
                : isSchemaDrift()
                  ? t("startupFailure.driftHint")
                  : t("startupFailure.hint")}
            </Text>
          </View>

          <If when={diagnosticText().length > 0}>
            <View
              testID="failure-diagnostic"
              class="rounded-[8px] border border-border bg-muted/40 px-3 py-2 gap-0.5"
            >
              <Text class="text-[11px] font-medium text-muted-foreground">
                {t("startupFailure.detailLabel")}
              </Text>
              <Text
                testID="failure-diagnostic-text"
                class="text-[11px] leading-[1.45] text-foreground"
              >
                {diagnosticText()}
              </Text>
            </View>
          </If>

          <If when={otherBooks().length > 0}>
            <View
              testID="failure-switch-book-channel"
              class="gap-2 rounded-[8px] border border-border bg-secondary/40 p-3.5"
            >
              <Text class="text-[13px] font-semibold text-foreground">
                {t("startupFailure.switchChannelTitle")}
              </Text>
              <Text class="text-[12px] text-muted-foreground">
                {t("startupFailure.switchChannelHint")}
              </Text>
              <View class="gap-1.5">
                <Each of={otherBooks()} key={(b) => b.id}>
                  {(book) => (
                    <Button
                      testID={`failure-switch-book-${book().id}`}
                      disabled={switchingBookId() !== null || submitting() || restoring()}
                      class={`${touchControlHeight("min-h-9 py-1.5")} px-3 w-full rounded-[8px] border border-border bg-card flex-row items-center justify-between gap-2 disabled:opacity-50`}
                      onPress={() => {
                        void switchToOtherBook(book());
                      }}
                    >
                      <Text class="text-[13px] font-medium text-foreground truncate">
                        {book().name}
                      </Text>
                      <If when={book().kind === "demo"}>
                        <View class="px-1.5 py-0.5 rounded-full bg-secondary shrink-0">
                          <Text class="text-[11px] font-medium text-muted-foreground">
                            {t("books.panel.demoBadge")}
                          </Text>
                        </View>
                      </If>
                    </Button>
                  )}
                </Each>
              </View>
            </View>
          </If>

          <Each of={channels()} key={(ch) => ch}>
            {(ch) => (
              <If
                when={ch() === "upgrade"}
                else={
                  <If
                    when={ch() === "reset"}
                    else={
                      <View class="gap-2 rounded-[8px] border border-border bg-secondary/40 p-3.5">
                        <Text class="text-[13px] font-semibold text-foreground">
                          {t("startupFailure.restoreChannelTitle")}
                        </Text>
                        <Text class="text-[12px] text-muted-foreground">
                          {t("startupFailure.restoreChannelHint")}
                        </Text>
                        <Button
                          testID="failure-restore-open"
                          class={`${touchControlHeight("h-8")} w-full rounded-[8px] items-center justify-center ${
                            isSchemaDrift() ? "bg-primary" : "border border-border bg-secondary"
                          }`}
                          onPress={() => {
                            void pickRestore();
                          }}
                        >
                          <Text
                            class={`text-[13px] font-medium ${
                              isSchemaDrift()
                                ? "text-primary-foreground"
                                : "text-secondary-foreground"
                            }`}
                          >
                            {t("startupFailure.restoreButton")}
                          </Text>
                        </Button>
                      </View>
                    }
                  >
                    <View class="gap-2 rounded-[8px] border border-border bg-secondary/40 p-3.5">
                      <Text class="text-[13px] font-semibold text-foreground">
                        {t("startupFailure.resetChannelTitle")}
                      </Text>
                      <Text class="text-[12px] text-muted-foreground">
                        {t("startupFailure.resetChannelHint")}
                      </Text>
                      <Button
                        testID="failure-reset-open"
                        class={`${touchControlHeight("h-8")} w-full rounded-[8px] items-center justify-center ${
                          isSchemaDrift() ? "border border-border bg-secondary" : "bg-destructive"
                        }`}
                        onPress={() => {
                          errorText.set("");
                          confirmOpen.set(true);
                        }}
                      >
                        <Text
                          class={`text-[13px] font-medium ${
                            isSchemaDrift()
                              ? "text-secondary-foreground"
                              : "text-destructive-foreground"
                          }`}
                        >
                          {t("startupFailure.resetButton")}
                        </Text>
                      </Button>
                    </View>
                  </If>
                }
              >
                <View class="gap-2 rounded-[8px] border border-border bg-secondary/40 p-3.5">
                  <Text class="text-[13px] font-semibold text-foreground">
                    {t("startupFailure.upgradeChannelTitle")}
                  </Text>
                  <Text class="text-[12px] text-muted-foreground">
                    {t("startupFailure.upgradeChannelHint")}
                  </Text>
                  <Button
                    testID="failure-upgrade-open"
                    class={`${touchControlHeight("h-8")} w-full rounded-[8px] bg-primary items-center justify-center`}
                    onPress={() => {
                      void openUrl(RELEASE_PAGE_URL).catch(() => {});
                    }}
                  >
                    <Text class="text-[13px] font-medium text-primary-foreground">
                      {t("startupFailure.upgradeButton")}
                    </Text>
                  </Button>
                </View>
              </If>
            )}
          </Each>

          <If when={errorText().length > 0}>
            <Text testID="failure-error" class="text-[12px] text-destructive">
              {errorText()}
            </Text>
          </If>
        </View>
      </Scroll>

      <AppDialog
        name="failure-reset-confirm"
        testID="failure-reset-modal"
        open={() => confirmOpen()}
        onOpenChange={(open) => {
          if (!open && !submitting()) confirmOpen.set(false);
        }}
        closeOnEscape={!submitting()}
      >
        <View class={`${modalCardClass("w-[420px]")} p-5 gap-3.5`} style={modalCardStyle(420)}>
          <Text class="text-[16px] font-semibold text-card-foreground">
            {t("startupFailure.resetTitle")}
          </Text>
          <View class="rounded-[8px] border border-destructive/40 bg-destructive/10 p-3 gap-1">
            <Text class="text-[13px] font-semibold text-destructive">
              {t("startupFailure.resetWarnTitle")}
            </Text>
            <Text class="text-[12px] text-destructive">{t("startupFailure.resetConsequence")}</Text>
          </View>
          <Text class="text-[12px] leading-[1.6] text-muted-foreground">
            {t("startupFailure.resetBody")}
          </Text>
          <View class="flex-row justify-end gap-2">
            <Button
              testID="failure-reset-cancel"
              disabled={submitting()}
              class={`${touchControlHeight("h-8")} px-3 rounded-[8px] border border-border bg-secondary items-center justify-center`}
              onPress={() => {
                confirmOpen.set(false);
              }}
            >
              <Text class="text-[13px] text-secondary-foreground">
                {t("startupFailure.resetCancel")}
              </Text>
            </Button>
            <Button
              testID="failure-reset-confirm"
              disabled={submitting()}
              class={`${touchControlHeight("h-8")} px-3 rounded-[8px] bg-destructive items-center justify-center`}
              onPress={() => {
                void confirmReset();
              }}
            >
              <Text class="text-[13px] font-medium text-destructive-foreground">
                {t("startupFailure.resetConfirm")}
              </Text>
            </Button>
          </View>
        </View>
      </AppDialog>

      <RestoreConfirmModal
        name="failure-restore-confirm"
        testID="failure-restore-modal"
        title={() => t("startupFailure.restoreChannelTitle")}
        confirmLabel={() => t("startupFailure.restoreButton")}
        cancelLabel={() => t("startupFailure.resetCancel")}
        path={() => restorePath()}
        passphrase={() => restorePassphrase()}
        submitting={() => restoring()}
        onPassphraseChange={(val) => {
          restorePassphrase.set(val);
        }}
        onCancel={() => {
          restorePath.set(null);
        }}
        onConfirm={() => {
          void confirmRestore();
        }}
      />
    </View>
  );
}
