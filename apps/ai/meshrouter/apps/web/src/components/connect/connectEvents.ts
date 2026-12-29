/** The Mac app sends this to this computer's own page, so the name must not change. */
export const CONNECT_PHONE_EVENT = "meshrouter:connect-phone";
export const COMPUTERS_EVENT = "meshrouter:computers";

export const openConnectPhone = () => window.dispatchEvent(new Event(CONNECT_PHONE_EVENT));
export const openComputers = () => window.dispatchEvent(new Event(COMPUTERS_EVENT));
