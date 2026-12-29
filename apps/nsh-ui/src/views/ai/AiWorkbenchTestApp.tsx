import { cleanup, mount, View } from "nsh";
import { Button } from "nsh/base";
import { LedgerRuntime } from "../../api";
import { ToastHost } from "../../shell/ToastHost";
import {
  handleLedgerChanged,
  startReferencePushSync,
  stopReferencePushSync,
} from "../../state/referenceStore";
import { registerGlobalShortcuts } from "../../state/shortcuts";
import {
  AGENT_APPROVAL_REQUEST_EVENT,
  AGENT_EVENT_NAME,
  API_SERVER_STATUS_EVENT,
  type AgentEvent,
  type ApiServerStatus,
  type WriteApprovalRequest,
} from "../../types";
import { apiStatus, handleAgentEvent, handleApprovalRequestEvent } from "./agentStore";
import { AiWorkbenchView } from "./AiWorkbenchView";

interface QueuedTestEvent {
  event: string;
  payload: unknown;
}

async function drainTestEvents(): Promise<void> {
  const fn = (LedgerRuntime as { appBuildInfo?: () => unknown }).appBuildInfo;
  if (typeof fn !== "function") return;
  const info = (await Promise.resolve(fn())) as { events?: unknown } | null;
  const items = info?.events;
  if (!Array.isArray(items)) return;
  for (const raw of items as QueuedTestEvent[]) {
    if (!raw || typeof raw !== "object") continue;
    if (raw.event === "ledger:changed") {
      handleLedgerChanged(raw.payload);
    } else if (raw.event === AGENT_EVENT_NAME && raw.payload && typeof raw.payload === "object") {
      handleAgentEvent(raw.payload as AgentEvent);
    } else if (
      raw.event === AGENT_APPROVAL_REQUEST_EVENT &&
      raw.payload &&
      typeof raw.payload === "object"
    ) {
      handleApprovalRequestEvent(raw.payload as WriteApprovalRequest);
    } else if (
      raw.event === API_SERVER_STATUS_EVENT &&
      raw.payload &&
      typeof raw.payload === "object"
    ) {
      apiStatus.set(raw.payload as ApiServerStatus);
    }
  }
}

function AiWorkbenchTestApp() {
  const unbindShortcuts = registerGlobalShortcuts(() => true);
  startReferencePushSync();

  cleanup(() => {
    unbindShortcuts();
    stopReferencePushSync();
  });

  return (
    <View testID="ai-test-root" class="flex-1 bg-background p-3">
      <AiWorkbenchView />
      <Button
        testID="test-drain-events"
        class="absolute top-0 right-0 h-2 w-2 items-center justify-center opacity-0"
        onPress={() => {
          void drainTestEvents();
        }}
      />
      <ToastHost />
    </View>
  );
}

mount(() => <AiWorkbenchTestApp />);
