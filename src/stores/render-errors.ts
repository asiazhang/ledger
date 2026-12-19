import { defineStore } from "pinia";
import { ref } from "vue";

const AUTO_DISMISS_MS = 15000;

export const useRenderErrorsStore = defineStore("render-errors", () => {
  const message = ref<string | null>(null);
  let timer: ReturnType<typeof setTimeout> | null = null;

  function clearTimer(): void {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function report(text: string): void {
    message.value = text;
    clearTimer();
    timer = setTimeout(() => {
      message.value = null;
      timer = null;
    }, AUTO_DISMISS_MS);
  }

  function dismiss(): void {
    clearTimer();
    message.value = null;
  }

  return { message, report, dismiss };
});
