import * as React from "react"

/** Overlays (Drawer/Sheet) render inside the phone frame, not document.body. */
export const PortalContainerContext = React.createContext<HTMLElement | null>(null)
export const usePortalContainer = () => React.useContext(PortalContainerContext) ?? undefined
