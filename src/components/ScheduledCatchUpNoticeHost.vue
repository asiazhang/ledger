<script setup lang="ts">
import { onMounted } from "vue";
import { useMessage } from "naive-ui";
import { useScheduledCatchUpNotice } from "@/composables/useScheduledCatchUpNotice";

const message = useMessage();
const notice = useScheduledCatchUpNotice((content) => message.info(content));

onMounted(() => {
  void notice.init();
});
</script>

<template></template>
