import type {
  PensionEstimate,
  PensionProfile,
  PensionProfileInput,
  PensionProfileSnapshot,
} from "@ledger/types";
import { invoke } from "./invoke";

export const pensionApi = {
  getPensionProfile: () => invoke<PensionProfileSnapshot>("get_pension_profile"),
  estimatePension: (input: PensionProfileInput) =>
    invoke<PensionEstimate>("estimate_pension", { input }),
  savePensionProfile: (input: PensionProfileInput) =>
    invoke<PensionProfile>("save_pension_profile", { input }),
};
