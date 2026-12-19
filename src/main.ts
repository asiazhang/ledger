import "./assets/global.css";
import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "./App.vue";
import { restoreLastView, router } from "./router";
import { initAppLocale } from "@ledger/i18n";
import { installGlobalErrorHandler } from "@/composables/global-error-handler";
import { STARTUP_TIMEOUT_MS, useEncryptionGate } from "@/backup/useEncryptionGate";

function withStartupTimeout<T>(pending: Promise<T>): Promise<T> {
  return Promise.race([
    pending,
    new Promise<T>((_resolve, reject) => {
      setTimeout(() => reject(new Error("startup-timeout")), STARTUP_TIMEOUT_MS);
    }),
  ]);
}

async function bootstrap() {
  if (import.meta.env.MODE === "mock") {
    const { installMockBackend } = await import("@ledger/mock-backend");
    installMockBackend();
  }

  const app = createApp(App);
  const pinia = createPinia();
  app.use(pinia);
  installGlobalErrorHandler(app, pinia);
  app.use(router);

  app.mount("#app");

  try {
    await withStartupTimeout(Promise.all([initAppLocale(), restoreLastView(router)]));
  } catch (e) {
    console.warn("启动初始化失败，进入启动失败屏", e);
    useEncryptionGate().markBootFailed();
  }
}

bootstrap();
