import { configDefaults, defineConfig } from "vitest/config";
import vue from "@vitejs/plugin-vue";
import { fileURLToPath, URL } from "node:url";

const DOM_PACKAGE_TEST_GLOBS = [
  "packages/i18n/src/__tests__/i18n-locale.test.ts",
  "packages/scheduled-plan-list/src/__tests__/useScheduledPlanList.test.ts",
  "packages/storage/src/__tests__/storage.test.ts",
  "packages/theme/src/__tests__/theme-contract.test.ts",
  "packages/ui-kit/src/__tests__/AppDrawer.test.ts",
  "packages/ui-kit/src/__tests__/AppModal.test.ts",
  "packages/ui-kit/src/__tests__/app-popover.test.ts",
  "packages/ui-kit/src/__tests__/NoteCopyButton.test.ts",
  "packages/ui-kit/src/__tests__/overlayRegistry.test.ts",
  "packages/utils/src/__tests__/category-chart.test.ts",
  "packages/utils/src/__tests__/time-period.test.ts",
  "packages/utils/src/__tests__/view-state.test.ts",
  "packages/window-tier/src/__tests__/useWindowTier.test.ts",
];

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    globals: true,
    clearMocks: true,
    testTimeout: 30_000,
    projects: [
      {
        test: {
          name: "app",
          environment: "jsdom",
          setupFiles: ["./packages/test-support/src/setup.ts", "./src/__tests__/app-setup.ts"],
          include: ["src/__tests__/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "packages",
          environment: "node",
          setupFiles: ["./packages/test-support/src/setup.ts"],
          include: ["packages/**/*.test.ts"],
          exclude: [...configDefaults.exclude, ...DOM_PACKAGE_TEST_GLOBS],
        },
      },
      {
        test: {
          name: "packages-dom",
          environment: "jsdom",
          setupFiles: ["./packages/test-support/src/setup.ts"],
          include: [...DOM_PACKAGE_TEST_GLOBS],
        },
      },
    ],
  },
});
