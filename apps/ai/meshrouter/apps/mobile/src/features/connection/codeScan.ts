import type { ConnectProblem } from "../../gate/connectCode";

/** One look through the camera for the website's code. */
export function createCodeScan() {
  let read = false;
  return {
    /** Asks for the camera. Null when it may open. */
    async open(
      requestPermission: () => Promise<{ readonly granted: boolean }>,
    ): Promise<ConnectProblem | null> {
      const granted = await requestPermission().then(
        (permission) => permission.granted,
        () => false,
      );
      if (!granted) return "noCamera";
      read = false;
      return null;
    },
    /** The camera reports one code many times before it closes: true only for the first. */
    first(): boolean {
      if (read) return false;
      read = true;
      return true;
    },
  };
}
