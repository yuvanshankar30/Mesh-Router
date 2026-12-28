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
    /**
     * True only for the first thing that ends this look: a code, a camera that fails, Paste code or Cancel. The
     * camera reports one code many times, and can report a failure late.
     */
    first(): boolean {
      if (read) return false;
      read = true;
      return true;
    },
  };
}
