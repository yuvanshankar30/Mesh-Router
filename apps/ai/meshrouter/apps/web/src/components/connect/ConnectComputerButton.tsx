import { useGT } from "gt-react";

import { isGateApp } from "../../env";
import { Button } from "../ui/button";
import { openComputers } from "./connectEvents";

/** The website has no Computers window: it connects one on its own page. */
export function ConnectComputerButton() {
  const gt = useGT();
  return isGateApp() ? (
    <Button
      size="sm"
      render={<a href="/signin/connect" target="_blank" rel="noreferrer noopener" />}
    >
      {gt`Connect a computer`}
    </Button>
  ) : (
    <Button size="sm" onClick={openComputers}>
      {gt`Connect a computer`}
    </Button>
  );
}
