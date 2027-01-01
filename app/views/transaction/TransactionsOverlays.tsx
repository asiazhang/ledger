import { Overlay, Text, View } from "nsh";
import { Button, Menu, MenuItem } from "nsh/base";
import { AppDialog } from "../../components";
import { t } from "nsh/i18n";
import { formatAmount } from "../../money";
import type { Transaction } from "../../types";
import { supportsRowDuplicate, supportsRowEdit } from "../../state/coreDomain";
import {
  keyboardBottomOffset,
  modalCardClass,
  modalCardStyle,
  touchControlHeight,
} from "../../state/responsive";
import { categoryPath, currencyByCode } from "../../state/referenceStore";
import type { EditableKind } from "./TransactionModal";

export interface TransactionsMenuState {
  open: boolean;
  row: Transaction | null;
  x: number;
  y: number;
}

export interface TransactionsMobileFabProps {
  open: () => boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (kind: EditableKind) => void;
}

export function TransactionsMobileFab(props: TransactionsMobileFabProps) {
  return (
    <Overlay
      class="fixed z-30 right-4 pointer-events-box-none"
      style={{ bottom: keyboardBottomOffset(16) }}
    >
      <Menu
        open={props.open()}
        presentation="popover"
        placement="top"
        align="end"
        offset={8}
        popupClass="rounded-[12px] border border-border bg-popover shadow-2xl p-1.5 w-[148px]"
        onOpenChange={(e) => {
          props.onOpenChange(Boolean(e.open));
        }}
        trigger={
          <Button
            testID="tx-mobile-fab"
            accessibilityLabel={t("transactions.create.button")}
            class="w-14 h-14 rounded-full bg-primary shadow-xl items-center justify-center active:opacity-90"
          >
            <Text class="text-[26px] leading-[1] font-medium text-primary-foreground">
              {props.open() ? "×" : "+"}
            </Text>
          </Button>
        }
      >
        <View testID="tx-mobile-fab-menu" class="gap-1">
          {(["expense", "income", "transfer"] as EditableKind[]).map((k) => (
            <MenuItem
              testID={`tx-fab-create-${k}`}
              class="w-full h-12 px-3 rounded-[8px] flex-row items-center justify-start gap-2 hover:bg-accent focus:bg-accent active:bg-accent"
              onSelect={() => {
                props.onCreate(k);
              }}
            >
              <View
                class={`w-2 h-2 rounded-full ${
                  k === "expense" ? "bg-destructive" : k === "income" ? "bg-success" : "bg-info"
                }`}
              />
              <Text class="text-[14px] font-medium text-foreground">
                {t(`transactions.kind.${k}`)}
              </Text>
            </MenuItem>
          ))}
        </View>
      </Menu>
    </Overlay>
  );
}

export interface TransactionsDesktopContextMenuProps {
  state: () => TransactionsMenuState;
  onClose: () => void;
  onOpenDetail: (tx: Transaction) => void;
  onOpenEdit: (tx: Transaction) => void;
  onOpenDuplicate: (tx: Transaction) => void;
  onOpenRefund: (tx: Transaction) => void;
  onRequestDelete: (tx: Transaction) => void;
}

export function TransactionsDesktopContextMenu(props: TransactionsDesktopContextMenuProps) {
  return (
    <>
      {() => {
        const st = props.state();
        if (!st.open || !st.row) return null;
        const target = st.row;
        return (
          <>
            <View
              testID="tx-context-menu-backdrop"
              style={{ position: "fixed", left: 0, top: 0, right: 0, bottom: 0, zIndex: 40 }}
              onPress={props.onClose}
            />
            <View
              testID="tx-context-menu"
              style={{ position: "fixed", left: st.x, top: st.y, zIndex: 50 }}
              class="w-44 rounded-[10px] border border-border bg-popover shadow-2xl p-1 gap-0.5"
            >
              <View
                role="menuitem"
                testID="tx-menu-detail"
                class="rounded-[6px] px-3 justify-center hover:bg-accent py-2"
                onPress={() => props.onOpenDetail(target)}
              >
                <Text class="text-[12px] text-foreground">{t("transactions.menu.detail")}</Text>
              </View>
              <If when={supportsRowEdit(target)}>
                <View
                  role="menuitem"
                  testID="tx-menu-edit"
                  class="rounded-[6px] px-3 justify-center hover:bg-accent py-2"
                  onPress={() => props.onOpenEdit(target)}
                >
                  <Text class="text-[12px] text-foreground">{t("transactions.menu.edit")}</Text>
                </View>
              </If>
              <If when={supportsRowDuplicate(target)}>
                <View
                  role="menuitem"
                  testID="tx-menu-duplicate"
                  class="rounded-[6px] px-3 justify-center hover:bg-accent py-2"
                  onPress={() => props.onOpenDuplicate(target)}
                >
                  <Text class="text-[12px] text-foreground">
                    {t("transactions.menu.duplicate")}
                  </Text>
                </View>
              </If>
              <If when={target.kind === "expense" && target.fundings.length === 0}>
                <View
                  role="menuitem"
                  testID="tx-menu-refund"
                  class="rounded-[6px] px-3 justify-center hover:bg-accent py-2"
                  onPress={() => props.onOpenRefund(target)}
                >
                  <Text class="text-[12px] text-foreground">{t("transactions.menu.refund")}</Text>
                </View>
              </If>
              <View class="h-[1px] bg-border/70 my-0.5" />
              <View
                role="menuitem"
                testID="tx-menu-delete"
                class="rounded-[6px] px-3 justify-center hover:bg-destructive/12 py-2"
                onPress={() => props.onRequestDelete(target)}
              >
                <Text class="text-[12px] text-destructive">{t("transactions.menu.delete")}</Text>
              </View>
            </View>
          </>
        );
      }}
    </>
  );
}

export interface TransactionsDeleteDialogsProps {
  deleteTarget: () => Transaction | null;
  deleting: () => boolean;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
  batchConfirmOpen: () => boolean;
  batchDeleting: () => boolean;
  batchSelectedCount: () => number;
  onCancelBatchDelete: () => void;
  onConfirmBatchDelete: () => void;
}

export function TransactionsDeleteDialogs(props: TransactionsDeleteDialogsProps) {
  return (
    <>
      <AppDialog
        name="tx-delete-confirm"
        testID="tx-delete-dialog"
        open={() => props.deleteTarget() !== null}
        onOpenChange={(next) => {
          if (!next) props.onCancelDelete();
        }}
      >
        <View class={`${modalCardClass("w-[400px]")} p-5 gap-3`} style={modalCardStyle(400)}>
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("transactions.deleteDialog.title")}
          </Text>
          <Text class="text-[13px] text-foreground">
            {() => {
              const target = props.deleteTarget();
              if (!target) return "";
              return t("transactions.deleteDialog.contentWithInfo", {
                date: target.date,
                amount: formatAmount(target.amount_cents, currencyByCode(target.currency_code)),
                category: target.category_id ? categoryPath(target.category_id) || "-" : "-",
              });
            }}
          </Text>
          <View class="flex-row items-center justify-end gap-2 pt-1">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary hover:bg-accent items-center justify-center`}
              onPress={props.onCancelDelete}
            >
              <Text class="text-[12px] text-secondary-foreground">
                {t("transactions.deleteDialog.cancel")}
              </Text>
            </Button>
            <Button
              testID="tx-delete-confirm-btn"
              disabled={props.deleting()}
              class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-destructive disabled:opacity-50 items-center justify-center`}
              onPress={props.onConfirmDelete}
            >
              <Text class="text-[12px] font-medium text-destructive-foreground">
                {t("transactions.deleteDialog.confirm")}
              </Text>
            </Button>
          </View>
        </View>
      </AppDialog>

      <AppDialog
        name="tx-batch-delete-confirm"
        testID="tx-batch-delete-dialog"
        open={props.batchConfirmOpen}
        onOpenChange={(next) => {
          if (!next) props.onCancelBatchDelete();
        }}
      >
        <View
          class={`${modalCardClass("w-[420px]")} border-destructive/50 p-5 gap-3`}
          style={modalCardStyle(420)}
        >
          <Text class="text-[15px] font-semibold text-destructive">
            {t("transactions.batchDelete.title")}
          </Text>
          <Text class="text-[13px] text-foreground">
            {t("transactions.batchDelete.strongWarning", { n: props.batchSelectedCount() })}
          </Text>
          <View class="flex-row items-center justify-end gap-2 pt-1">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary hover:bg-accent items-center justify-center`}
              onPress={props.onCancelBatchDelete}
            >
              <Text class="text-[12px] text-secondary-foreground">
                {t("transactions.deleteDialog.cancel")}
              </Text>
            </Button>
            <Button
              testID="tx-batch-delete-confirm-btn"
              disabled={props.batchDeleting()}
              class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-destructive disabled:opacity-50 items-center justify-center`}
              onPress={props.onConfirmBatchDelete}
            >
              <Text class="text-[12px] font-medium text-destructive-foreground">
                {t("transactions.deleteDialog.confirm")}
              </Text>
            </Button>
          </View>
        </View>
      </AppDialog>
    </>
  );
}
