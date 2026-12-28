/**
 * The gate answered `signed_out`. Only a phone it says was removed forgets its computers: with them
 * go the chats and unsent messages, which a session that merely ran out must keep.
 */
export async function noticeSignedOut(
  body: unknown,
  phone: { readonly forget: () => Promise<void>; readonly signOut: () => void },
): Promise<void> {
  const answer = body as { error?: unknown; removed?: unknown } | null;
  if (answer?.error !== "signed_out") return;
  if (answer.removed === true) {
    await phone.forget().catch((error: unknown) => {
      // The gate keeps saying `removed`, so the next request tries again.
      console.warn("[gate] could not forget the computers", error);
    });
  }
  phone.signOut();
}
