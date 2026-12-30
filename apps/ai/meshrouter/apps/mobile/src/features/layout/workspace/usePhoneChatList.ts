import { Platform } from "react-native";

import { useDeviceType } from "../../../native/native-layout-metrics";

/**
 * The phone's flat chat list: iPhone and the folded Duo. An iPad and the unfolded Duo keep the
 * list with folders. A list in a sidebar keeps folders too, which the caller checks.
 */
export function usePhoneChatList(): boolean {
  const deviceType = useDeviceType();
  return Platform.OS === "ios" && (deviceType === "phone" || deviceType === "duo-folded");
}
