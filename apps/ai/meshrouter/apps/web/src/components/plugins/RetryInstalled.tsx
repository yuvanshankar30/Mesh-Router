import { useGT } from "gt-react";

import { Button } from "../ui/button";
import { type Installed, useSlow } from "./usePluginChange";

/** Has the agents read their plugins again. */
export function RetryInstalled({ installed }: { readonly installed: Installed }) {
  const gt = useGT();
  const slow = useSlow(installed.retrying);
  return (
    <Button
      size="compact"
      variant="outline"
      className="pointer-coarse:h-11"
      disabled={slow}
      onClick={() => void installed.retry()}
    >
      {slow ? gt`Refreshing…` : gt`Try again`}
    </Button>
  );
}
