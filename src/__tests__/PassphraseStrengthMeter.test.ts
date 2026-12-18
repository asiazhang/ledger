import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import PassphraseStrengthMeter from "@/settings/PassphraseStrengthMeter.vue";

describe("PassphraseStrengthMeter（#2310）", () => {
  it("强度标签下常驻一句判据说明", () => {
    const wrapper = mount(PassphraseStrengthMeter, {
      props: { assessment: { score: 1, tier: "weak", percent: 40 } },
    });
    expect(wrapper.text()).toContain("弱");
    expect(wrapper.text()).toContain("长度");
    expect(wrapper.text()).toContain("组合");
  });
});
