import { MESHROUTER_WEBSITE_COMPUTERS_URL } from "@meshrouter/contracts/meshrouterLinks";
import { T, useGT } from "gt-react";

import { isGateApp } from "../../env";
import { Button } from "../ui/button";
import { openComputers } from "./connectEvents";

/** The website shows the computers in its own settings, so there it only says how to add one. */
export function ConnectComputerButton() {
  const gt = useGT();
  return isGateApp() ? (
    <a
      className="text-sm underline underline-offset-4"
      href={MESHROUTER_WEBSITE_COMPUTERS_URL}
      target="_blank"
      rel="noreferrer noopener"
    >
      <T>How to add a computer to your website</T>
    </a>
  ) : (
    <Button size="sm" onClick={openComputers}>
      {gt`Connect a computer`}
    </Button>
  );
}
