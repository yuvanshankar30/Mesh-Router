import { describe, expect, it, vi } from "vite-plus/test";

import { noticeSignedOut } from "./signedOut";

const phone = () => ({ forget: vi.fn(async () => {}), signOut: vi.fn() });

// `forget` is the sign-out clean-up: it deletes the computers, chats and drafts.
describe("a phone the gate signs out", () => {
  it("keeps computers and drafts when the session only ran out", async () => {
    const actions = phone();
    await noticeSignedOut({ error: "signed_out" }, actions);
    expect(actions.signOut).toHaveBeenCalledOnce();
    expect(actions.forget).not.toHaveBeenCalled();
  });

  it("deletes them when it was removed", async () => {
    const actions = phone();
    await noticeSignedOut({ error: "signed_out", removed: true }, actions);
    expect(actions.forget).toHaveBeenCalledOnce();
    expect(actions.signOut).toHaveBeenCalledOnce();
  });

  it("does neither for another refusal", async () => {
    const actions = phone();
    await noticeSignedOut({ error: "refused", removed: true }, actions);
    await noticeSignedOut(null, actions);
    expect(actions.forget).not.toHaveBeenCalled();
    expect(actions.signOut).not.toHaveBeenCalled();
  });
});
