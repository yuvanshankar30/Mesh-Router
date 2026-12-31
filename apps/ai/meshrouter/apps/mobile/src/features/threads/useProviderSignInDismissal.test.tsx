import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import type { ServerProvider } from "@meshrouter/contracts/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vite-plus/test";
import { useProviderSignInDismissal } from "./useProviderSignInDismissal";

function Banner({ provider }: { provider: ServerProvider }) {
  const { visible, dismiss } = useProviderSignInDismissal(provider, "computer");
  return visible ? <button onClick={dismiss}>Dismiss</button> : null;
}

it("dismisses an ending warning until the sign-in expires", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const provider: ServerProvider = {
    instanceId: ProviderInstanceId.make("claude"),
    driver: ProviderDriverKind.make("claudeAgent"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-26T00:00:00Z",
    models: [],
    skills: [],
    slashCommands: [],
  };
  const render = (reason: "ending" | "expired", endsAt: string) =>
    act(() =>
      root.render(
        <Banner
          provider={{ ...provider, auth: { ...provider.auth, signInEnd: { reason, endsAt } } }}
        />,
      ),
    );
  try {
    await render("ending", "2026-12-27T00:00:00Z");
    expect(container.querySelector("button")).not.toBeNull();
    await act(() => container.querySelector("button")!.click());
    await render("ending", "2026-12-28T00:00:00Z");
    expect(container.textContent).toBe("");
    await render("expired", "2026-12-28T00:00:00Z");
    expect(container.querySelector("button")).not.toBeNull();
  } finally {
    await act(() => root.unmount());
  }
});
