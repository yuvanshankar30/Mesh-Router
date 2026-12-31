import { useAtomValue } from "@effect/atom-react";
import { connectionErrorText } from "@meshrouter/client-runtime/connection";
import { useGT, useMessages } from "gt-react";

import { connectionFailures } from "../components/NoProjectsHero.logic";
import { type EnvironmentPresentation, useEnvironments } from "../state/environments";
import { unseenComputersAtom } from "./computers";

interface Computer extends Pick<EnvironmentPresentation, "environmentId" | "label" | "connection"> {
  readonly entry: Pick<EnvironmentPresentation["entry"], "enabled">;
}

export function UnseenComputers() {
  return <MissingComputers environments={useEnvironments().environments} />;
}

/** Computers whose chats are missing here, and why: they are off, or refuse the connection. */
export function MissingComputers(props: { readonly environments: ReadonlyArray<Computer> }) {
  const gt = useGT();
  const m = useMessages();
  const { failed } = connectionFailures(props.environments);
  const off = useAtomValue(unseenComputersAtom).split("\n").filter(Boolean);
  if (off.length === 0 && failed.length === 0) return null;
  return (
    <ul className="flex flex-col">
      {off.map((environment) => (
        <li key={environment} className="truncate px-2 py-1 text-sm text-muted-foreground">
          {gt`${{ environment }} is offline`}
        </li>
      ))}
      {failed.map(({ environmentId, connection, label }) => (
        <li key={environmentId} className="px-2 py-1 text-sm wrap-break-word text-muted-foreground">
          {connectionErrorText(connection, m) ?? label}
        </li>
      ))}
    </ul>
  );
}
