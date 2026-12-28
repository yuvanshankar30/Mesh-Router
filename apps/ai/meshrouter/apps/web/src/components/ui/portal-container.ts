import { createContext, use } from "react";

/**
 * Where popups mount. Unset means this document's body. A thread pop-out sets its own window's
 * body, because a popup left in the main window opens on the wrong screen.
 */
export const PortalContainerContext = createContext<HTMLElement | undefined>(undefined);

export const usePortalContainer = () => use(PortalContainerContext);

/**
 * The area popovers and menus below this stay inside, nested ones included. Unset means the window.
 */
export const PopupBoundaryContext = createContext<Element | null>(null);

export const usePopupBoundary = () => use(PopupBoundaryContext) ?? undefined;
