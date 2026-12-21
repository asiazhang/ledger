<script setup lang="ts">
import { h, onBeforeUnmount, onMounted } from "vue";
import { NButton, useMessage } from "naive-ui";
import { useRouter } from "vue-router";
import { useScheduledCatchUpNotice } from "@/composables/useScheduledCatchUpNotice";
import { t } from "@ledger/i18n";

const message = useMessage();
const router = useRouter();
const notice = useScheduledCatchUpNotice((content) =>
  message.info(
    () =>
      h("span", null, [
        content,
        h(
          NButton,
          {
            size: "tiny",
            quaternary: true,
            type: "primary",
            style: "margin-left: 8px",
            "data-testid": "catchup-view-plans",
            onClick: () => void router.push({ name: "scheduled" }),
          },
          () => t("dashboard.scheduledReminders.viewPlans"),
        ),
      ]),
    { duration: 8000 },
  ),
);

onMounted(() => {
  void notice.init();
});

onBeforeUnmount(() => {
  notice.dispose();
});
</script>

<template></template>
