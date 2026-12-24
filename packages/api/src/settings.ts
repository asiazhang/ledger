import type {
  ApiServerStatus,
  AppBuildInfo,
  BaseCurrencyState,
  BootStatus,
  LogLevelState,
} from "@ledger/types";
import { invoke } from "./invoke";

export const settingsApi = {
  setAutoExecutionEnabled: (enabled: boolean) =>
    invoke<void>("set_auto_execution_enabled", { enabled }),
  getAppBuildInfo: () => invoke<AppBuildInfo>("app_build_info"),
  restartApp: () => invoke<void>("restart_app"),
  confirmWindowClose: () => invoke<void>("confirm_window_close"),

  getBootStatus: () => invoke<BootStatus>("get_boot_status"),
  resetAfterStartupFailure: () => invoke<string | null>("reset_after_startup_failure"),

  getAiPrompt: () => invoke<string>("get_ai_prompt"),
  getApiServerStatus: () => invoke<ApiServerStatus>("get_api_server_status"),

  openLogDir: () => invoke<void>("open_log_dir"),
  logFrontendError: (message: string) => invoke<void>("log_frontend_error", { message }),
  revealInFileManager: (path: string) => invoke<void>("reveal_in_file_manager", { path }),

  getLogLevel: () => invoke<LogLevelState>("get_log_level"),
  setLogLevel: (level: string) => invoke<void>("set_log_level", { level }),

  getBaseCurrency: () => invoke<BaseCurrencyState>("get_base_currency"),
  setBaseCurrency: (code: string) => invoke<BaseCurrencyState>("set_base_currency", { code }),
};
