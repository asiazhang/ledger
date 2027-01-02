import { effect, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { isAvailable as isDesktopAvailable } from "nsh/desktop";
import { AppDialog } from "../components/AppDialog";
import { AppPopover } from "../components/AppPopover";
import { errorMessage } from "../errors";
import { t } from "nsh/i18n";
import type { Book } from "../types";
import {
  activeBook,
  activeBookId,
  books,
  booksFallbackReason,
  booksLoadFailed,
  booksLoading,
  booksMutable,
  createBook,
  createDemoBook,
  demoBook,
  demoBusy,
  refreshBooks,
  resetDemoBook,
  registerExistingBook,
  removeBook,
  renameBook,
  switchBook,
} from "../state/bookStore";
import { pickFolder } from "../state/desktop";
import { modalCardClass, modalCardStyle, touchControlHeight } from "../state/responsive";
import { toastError } from "../state/toast";

type NameModalIntent = { mode: "create" } | { mode: "rename"; book: Book } | null;

export function ResetDemoConfirmDialog(props: {
  open: () => boolean;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
}) {
  return (
    <AppDialog
      name="book-reset-demo-modal"
      testID="book-reset-demo-modal"
      open={props.open}
      onOpenChange={(open) => {
        if (!open && !demoBusy()) props.onClose();
      }}
    >
      <View class={`${modalCardClass("w-[380px]")} p-5 gap-4`} style={modalCardStyle(380)}>
        <Text class="text-[16px] font-semibold text-card-foreground">
          {t("books.resetDemoDialog.title")}
        </Text>
        <Text class="text-[13px] leading-[1.5] text-muted-foreground">
          {t("books.resetDemoDialog.content", {
            name: demoBook()?.name ?? t("books.panel.demoBadge"),
          })}
        </Text>
        <View class="flex-row justify-end gap-2">
          <Button
            class={`${touchControlHeight("h-8")} px-3 rounded-[8px] border border-border bg-secondary items-center justify-center`}
            disabled={demoBusy()}
            onPress={props.onClose}
          >
            <Text class="text-[13px] text-secondary-foreground">
              {t("books.resetDemoDialog.cancel")}
            </Text>
          </Button>
          <Button
            testID="book-reset-demo-confirm"
            disabled={demoBusy()}
            class={`${touchControlHeight("h-8")} px-3 rounded-[8px] bg-destructive items-center justify-center disabled:opacity-45`}
            onPress={() => {
              void props.onConfirm();
            }}
          >
            <Text class="text-[13px] font-medium text-destructive-foreground">
              {t("books.resetDemoDialog.confirm")}
            </Text>
          </Button>
        </View>
      </View>
    </AppDialog>
  );
}

export function BookSidebarEntry(props: { collapsed: () => boolean }) {
  const panelOpen = signal(false);
  const nameIntent = signal<NameModalIntent>(null);
  const nameDraft = signal("");
  const nameBusy = signal(false);
  const switchTarget = signal<Book | null>(null);
  const switching = signal(false);
  const removeTarget = signal<Book | null>(null);
  const removing = signal(false);
  const resetDemoOpen = signal(false);
  const registering = signal(false);

  effect(() => {
    if (props.collapsed()) {
      queueMicrotask(() => {
        panelOpen.set(false);
      });
    }
  });

  const openCreate = () => {
    nameDraft.set("");
    nameIntent.set({ mode: "create" });
  };

  const openRename = (book: Book) => {
    nameDraft.set(book.name);
    nameIntent.set({ mode: "rename", book });
  };

  const submitName = async () => {
    const intent = nameIntent();
    const trimmed = nameDraft().trim();
    if (!intent || !trimmed || nameBusy()) return;
    nameBusy.set(true);
    const ok =
      intent.mode === "create"
        ? await createBook(trimmed)
        : await renameBook(intent.book.id, trimmed);
    nameBusy.set(false);
    if (ok) nameIntent.set(null);
  };

  const confirmSwitch = async () => {
    const target = switchTarget();
    if (!target || switching()) return;
    switching.set(true);
    switchTarget.set(null);
    const ok = await switchBook(target);
    switching.set(false);
    if (ok) panelOpen.set(false);
  };

  const confirmRemove = async () => {
    const target = removeTarget();
    if (!target || removing()) return;
    removing.set(true);
    await removeBook(target);
    removing.set(false);
    removeTarget.set(null);
  };

  const handleDemoBook = async () => {
    if (demoBusy() || !booksMutable()) return;
    if (demoBook() === null) {
      await createDemoBook();
    } else {
      resetDemoOpen.set(true);
    }
  };

  const confirmResetDemo = async () => {
    if (demoBusy() || !booksMutable()) return;
    const ok = await resetDemoBook();
    if (ok) {
      resetDemoOpen.set(false);
      panelOpen.set(false);
    }
  };

  const handleRegisterExisting = async () => {
    if (registering() || !booksMutable()) return;
    try {
      const dir = await pickFolder(t("books.register.pickTitle"));
      if (!dir) return;
      registering.set(true);
      await registerExistingBook(dir);
    } catch (err) {
      toastError(errorMessage(err));
    } finally {
      registering.set(false);
    }
  };

  return (
    <View>
      <AppPopover
        name="book-switcher"
        testID="book-panel-popover"
        open={() => panelOpen()}
        onOpenChange={(open) => {
          panelOpen.set(open);
        }}
        placement="top"
        align="start"
        offset={8}
        popupClass="w-[260px] rounded-[10px] border border-border bg-popover p-2.5 shadow-2xl"
        trigger={
          <If
            when={!props.collapsed()}
            else={
              <Button
                testID="book-entry-float"
                accessibilityLabel={activeBook()?.name ?? t("books.entry.open")}
                class="w-9 h-8 rounded-[8px] items-center justify-center hover:bg-accent"
              >
                <View class="w-4 h-4 rounded-[4px] bg-primary/15 items-center justify-center">
                  <View class="w-2 h-2 rounded-[2px] bg-primary" />
                </View>
              </Button>
            }
          >
            <Button
              testID="book-entry"
              accessibilityLabel={t("books.entry.open")}
              class={`w-full ${touchControlHeight("min-h-8 py-1")} px-2.5 rounded-[8px] flex-row items-center justify-between gap-2 hover:bg-accent`}
            >
              <View class="flex-row items-center gap-2 min-w-0 flex-1">
                <View class="w-4 h-4 rounded-[4px] bg-primary/15 items-center justify-center shrink-0">
                  <View class="w-2 h-2 rounded-[2px] bg-primary" />
                </View>
                <Text
                  testID="book-entry-name"
                  class="flex-1 min-w-0 text-[13px] font-medium text-foreground truncate"
                >
                  {activeBook()?.name ?? t("books.entry.label")}
                </Text>
              </View>
              <Text class="text-[11px] text-muted-foreground shrink-0">⌃</Text>
            </Button>
          </If>
        }
      >
        <View class="gap-2">
          <If when={booksFallbackReason() !== null}>
            <View class="rounded-[8px] border border-warning/50 bg-warning/10 p-2 gap-0.5">
              <Text class="text-[12px] font-semibold text-warning">
                {t("books.fallback.title")}
              </Text>
              <Text class="text-[11px] text-muted-foreground">{booksFallbackReason() ?? ""}</Text>
            </View>
          </If>

          <If when={booksLoadFailed()}>
            <View class="flex-row items-center justify-between gap-2 px-1">
              <Text class="text-[12px] text-muted-foreground">{t("books.panel.loadFailed")}</Text>
              <Button
                testID="book-retry-btn"
                class="h-6 px-2 rounded-[6px] items-center justify-center hover:bg-accent"
                onPress={() => {
                  void refreshBooks();
                }}
              >
                <Text class="text-[12px] text-primary">{t("books.panel.retry")}</Text>
              </Button>
            </View>
          </If>

          <View class="gap-0.5">
            <Each of={books()} key={(b) => b.id}>
              {(book) => (
                <View
                  testID={`book-row-${book().id}`}
                  class={`flex-row items-center justify-between gap-1.5 rounded-[6px] px-2 py-1.5 ${
                    book().id === activeBookId() ? "bg-accent" : "hover:bg-accent/70"
                  }`}
                >
                  <Button
                    class="flex-1 min-w-0 items-start"
                    disabled={book().id === activeBookId() || !booksMutable()}
                    onPress={() => {
                      switchTarget.set(book());
                    }}
                  >
                    <Text class="text-[13px] text-foreground truncate">{book().name}</Text>
                  </Button>
                  <View class="flex-row items-center gap-1 shrink-0">
                    <If when={book().kind === "demo"}>
                      <View
                        testID={`book-demo-badge-${book().id}`}
                        class="px-1.5 py-0.5 rounded-full bg-secondary"
                      >
                        <Text class="text-[11px] font-medium text-muted-foreground">
                          {t("books.panel.demoBadge")}
                        </Text>
                      </View>
                    </If>
                    <If when={book().id === activeBookId()}>
                      <View class="px-1.5 py-0.5 rounded-full bg-primary/15">
                        <Text class="text-[11px] font-medium text-primary">
                          {t("books.panel.current")}
                        </Text>
                      </View>
                    </If>
                    <Button
                      testID={`book-rename-${book().id}`}
                      disabled={!booksMutable()}
                      accessibilityLabel={t("books.panel.rename")}
                      class="w-6 h-6 rounded-[4px] items-center justify-center hover:bg-secondary disabled:opacity-35"
                      onPress={() => {
                        openRename(book());
                      }}
                    >
                      <Text class="text-[11px] text-muted-foreground">改</Text>
                    </Button>
                    <If when={book().id !== activeBookId()}>
                      <Button
                        testID={`book-remove-${book().id}`}
                        disabled={!booksMutable()}
                        accessibilityLabel={t("books.panel.remove")}
                        class="w-6 h-6 rounded-[4px] items-center justify-center hover:bg-destructive/15 disabled:opacity-35"
                        onPress={() => {
                          removeTarget.set(book());
                        }}
                      >
                        <Text class="text-[11px] text-destructive">删</Text>
                      </Button>
                    </If>
                  </View>
                </View>
              )}
            </Each>
          </View>

          <If when={!booksLoading() && books().length === 0 && !booksLoadFailed()}>
            <Text class="text-[12px] text-muted-foreground px-2">{t("books.panel.empty")}</Text>
          </If>

          <View class="gap-1.5 pt-1 border-t border-border">
            <Button
              testID="book-create-open"
              disabled={!booksMutable()}
              class={`${touchControlHeight("h-8")} w-full rounded-[6px] border border-border border-dashed items-center justify-center hover:bg-accent disabled:opacity-40`}
              onPress={() => {
                openCreate();
              }}
            >
              <Text class="text-[12px] text-foreground">{t("books.panel.new")}</Text>
            </Button>
            <Button
              testID="book-demo-btn"
              disabled={!booksMutable() || demoBusy()}
              class={`${touchControlHeight("h-8")} w-full rounded-[6px] border border-dashed items-center justify-center disabled:opacity-40 ${
                demoBook() === null
                  ? "border-border hover:bg-accent"
                  : "border-destructive/40 hover:bg-destructive/10"
              }`}
              onPress={() => {
                void handleDemoBook();
              }}
            >
              <Text
                class={`text-[12px] ${
                  demoBook() === null ? "text-foreground" : "text-destructive"
                }`}
              >
                {demoBook() === null ? t("books.panel.createDemo") : t("books.panel.resetDemo")}
              </Text>
            </Button>
            <If when={isDesktopAvailable}>
              <Button
                testID="book-register-existing"
                disabled={!booksMutable() || registering()}
                class={`${touchControlHeight("h-8")} w-full rounded-[6px] border border-border border-dashed items-center justify-center hover:bg-accent disabled:opacity-40`}
                onPress={() => {
                  void handleRegisterExisting();
                }}
              >
                <Text class="text-[12px] text-foreground">{t("books.panel.registerExisting")}</Text>
              </Button>
            </If>
          </View>
        </View>
      </AppPopover>

      <AppDialog
        name="book-name-modal"
        testID="book-name-modal"
        open={() => nameIntent() !== null}
        onOpenChange={(open) => {
          if (!open && !nameBusy()) nameIntent.set(null);
        }}
      >
        <View class={`${modalCardClass("w-[360px]")} p-5 gap-4`} style={modalCardStyle(360)}>
          <Text class="text-[16px] font-semibold text-card-foreground">
            {nameIntent()?.mode === "rename"
              ? t("books.renameModal.title")
              : t("books.createModal.title")}
          </Text>
          <View class="gap-1.5">
            <Text class="text-[12px] text-muted-foreground">
              {t("books.createModal.nameLabel")}
            </Text>
            <Input
              testID="book-name-input"
              value={nameDraft()}
              onChange={(e) => {
                nameDraft.set(e.value);
              }}
              onSubmit={() => {
                void submitName();
              }}
              placeholder={t("books.createModal.namePlaceholder")}
              class="h-8 rounded-[8px] border border-input bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
            />
          </View>
          <View class="flex-row justify-end gap-2">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[8px] border border-border bg-secondary items-center justify-center`}
              disabled={nameBusy()}
              onPress={() => {
                nameIntent.set(null);
              }}
            >
              <Text class="text-[13px] text-secondary-foreground">
                {t("books.createModal.cancel")}
              </Text>
            </Button>
            <Button
              testID="book-name-submit"
              disabled={nameBusy() || nameDraft().trim().length === 0}
              class={`${touchControlHeight("h-8")} px-3 rounded-[8px] bg-primary items-center justify-center disabled:opacity-45`}
              onPress={() => {
                void submitName();
              }}
            >
              <Text class="text-[13px] font-medium text-primary-foreground">
                {nameIntent()?.mode === "rename"
                  ? t("books.renameModal.confirm")
                  : t("books.createModal.confirm")}
              </Text>
            </Button>
          </View>
        </View>
      </AppDialog>

      <AppDialog
        name="book-switch-modal"
        testID="book-switch-modal"
        open={() => switchTarget() !== null}
        onOpenChange={(open) => {
          if (!open && !switching()) switchTarget.set(null);
        }}
      >
        <View class={`${modalCardClass("w-[380px]")} p-5 gap-4`} style={modalCardStyle(380)}>
          <Text class="text-[16px] font-semibold text-card-foreground">
            {t("books.switchDialog.title")}
          </Text>
          <Text class="text-[13px] leading-[1.5] text-muted-foreground">
            {t("books.switchDialog.content", { name: switchTarget()?.name ?? "" })}
          </Text>
          <View class="flex-row justify-end gap-2">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[8px] border border-border bg-secondary items-center justify-center`}
              disabled={switching()}
              onPress={() => {
                switchTarget.set(null);
              }}
            >
              <Text class="text-[13px] text-secondary-foreground">
                {t("books.switchDialog.cancel")}
              </Text>
            </Button>
            <Button
              testID="book-switch-confirm"
              disabled={switching()}
              class={`${touchControlHeight("h-8")} px-3 rounded-[8px] bg-primary items-center justify-center`}
              onPress={() => {
                void confirmSwitch();
              }}
            >
              <Text class="text-[13px] font-medium text-primary-foreground">
                {t("books.switchDialog.confirm")}
              </Text>
            </Button>
          </View>
        </View>
      </AppDialog>

      <AppDialog
        name="book-remove-modal"
        testID="book-remove-modal"
        open={() => removeTarget() !== null}
        onOpenChange={(open) => {
          if (!open && !removing()) removeTarget.set(null);
        }}
      >
        <View class={`${modalCardClass("w-[380px]")} p-5 gap-4`} style={modalCardStyle(380)}>
          <Text class="text-[16px] font-semibold text-card-foreground">
            {t("books.panel.remove")}
          </Text>
          <Text class="text-[13px] leading-[1.5] text-muted-foreground">
            {t("books.panel.removeConfirm", { name: removeTarget()?.name ?? "" })}
          </Text>
          <View class="flex-row justify-end gap-2">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[8px] border border-border bg-secondary items-center justify-center`}
              disabled={removing()}
              onPress={() => {
                removeTarget.set(null);
              }}
            >
              <Text class="text-[13px] text-secondary-foreground">
                {t("books.createModal.cancel")}
              </Text>
            </Button>
            <Button
              testID="book-remove-confirm"
              disabled={removing()}
              class={`${touchControlHeight("h-8")} px-3 rounded-[8px] bg-destructive items-center justify-center`}
              onPress={() => {
                void confirmRemove();
              }}
            >
              <Text class="text-[13px] font-medium text-destructive-foreground">
                {t("books.panel.removeConfirmPositive")}
              </Text>
            </Button>
          </View>
        </View>
      </AppDialog>

      <ResetDemoConfirmDialog
        open={() => resetDemoOpen()}
        onClose={() => {
          resetDemoOpen.set(false);
        }}
        onConfirm={confirmResetDemo}
      />
    </View>
  );
}
