import * as Schema from "effect/Schema";
import { OLD_KEY } from "@meshrouter/contracts/legacyNames";

// Sign-out clears environments, so the wizard opt-out must persist separately.
export const CONNECT_ONBOARDING_OPT_OUT_STORAGE_KEY =
  `${OLD_KEY}:connect-onboarding-opt-out:v1` as const;

export const ConnectOnboardingOptOutSchema = Schema.Struct({
  optOutAccounts: Schema.Array(Schema.String),
});

export type ConnectOnboardingOptOutState = typeof ConnectOnboardingOptOutSchema.Type;

export const EMPTY_CONNECT_ONBOARDING_OPT_OUT_STATE: ConnectOnboardingOptOutState = {
  optOutAccounts: [],
};
