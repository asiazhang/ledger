import { Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { AppDialog } from "../components/AppDialog";
import { t } from "../../i18n";

export interface RestoreConfirmModalProps {
  name: string;
  testID?: string;
  title: () => string;
  confirmLabel: () => string;
  cancelLabel: () => string;
  path: () => string | null;
  passphrase: () => string;
  submitting: () => boolean;
  onPassphraseChange: (value: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export function RestoreConfirmModal(props: RestoreConfirmModalProps) {
  return (
    <AppDialog
      name={props.name}
      testID={props.testID}
      open={() => props.path() !== null}
      onOpenChange={(open) => {
        if (!open && !props.submitting()) props.onCancel();
      }}
    >
      <View class="w-[420px] rounded-[12px] border border-border bg-card p-5 gap-3.5 shadow-2xl">
        <Text class="text-[16px] font-semibold text-card-foreground">{props.title()}</Text>
        <Text class="text-[12px] text-muted-foreground">{props.path() ?? ""}</Text>
        <Input
          testID={props.testID ? `${props.testID}-passphrase` : undefined}
          value={props.passphrase()}
          onChange={(e) => {
            props.onPassphraseChange(e.value);
          }}
          masked
          placeholder={t("unlock.placeholder")}
          class="h-8 rounded-[8px] border border-input bg-background px-2.5 text-[13px] text-foreground"
        />
        <View class="flex-row justify-end gap-2">
          <Button
            class="h-8 px-3 rounded-[8px] border border-border bg-secondary items-center justify-center"
            onPress={props.onCancel}
          >
            <Text class="text-[13px] text-secondary-foreground">{props.cancelLabel()}</Text>
          </Button>
          <Button
            testID={props.testID ? `${props.testID}-confirm` : undefined}
            disabled={props.submitting()}
            class="h-8 px-3 rounded-[8px] bg-primary items-center justify-center"
            onPress={props.onConfirm}
          >
            <Text class="text-[13px] font-medium text-primary-foreground">
              {props.confirmLabel()}
            </Text>
          </Button>
        </View>
      </View>
    </AppDialog>
  );
}
