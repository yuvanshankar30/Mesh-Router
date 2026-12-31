import { describe, expect, it } from "vite-plus/test";

import { describeConnectDeviceClient } from "./ConnectionsSettings.logic";

describe("describeConnectDeviceClient", () => {
  it("joins what the device says about itself, once each", () => {
    expect(
      describeConnectDeviceClient({
        client: {
          label: "Work laptop",
          os: "macOS",
          browser: "Work laptop",
          deviceType: "desktop",
        },
      }),
    ).toBe("Work laptop · macOS");
  });

  it("says so when the device says nothing", () => {
    expect(describeConnectDeviceClient({})).toBe("Unknown device");
  });
});
