import { defineStore } from "pinia";
import { ref } from "vue";

export const SEARCH_PAGE_SIZE_DEFAULT = 20;

export const useSearchSessionStore = defineStore("search-session", () => {
  const keyword = ref("");

  const amountMinYuan = ref("");
  const amountMaxYuan = ref("");
  const dateFrom = ref<string | null>(null);
  const dateTo = ref<string | null>(null);
  const page = ref(1);
  const pageSize = ref(SEARCH_PAGE_SIZE_DEFAULT);

  function setPage(next: number) {
    page.value = next;
  }

  function setPageSize(next: number) {
    pageSize.value = next;
    page.value = 1;
  }

  function resetPage() {
    page.value = 1;
  }

  function resetAll() {
    keyword.value = "";
    amountMinYuan.value = "";
    amountMaxYuan.value = "";
    dateFrom.value = null;
    dateTo.value = null;
    resetPage();
  }

  return {
    keyword,
    amountMinYuan,
    amountMaxYuan,
    dateFrom,
    dateTo,
    page,
    pageSize,
    setPage,
    setPageSize,
    resetPage,
    resetAll,
  };
});
