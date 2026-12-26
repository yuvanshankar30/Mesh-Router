import { createFileRoute, redirect } from "@tanstack/react-router";

// Settings was removed; old bookmarks and links land on the home screen.
export const Route = createFileRoute("/settings/$")({
  beforeLoad: () => {
    throw redirect({ to: "/", replace: true });
  },
});
