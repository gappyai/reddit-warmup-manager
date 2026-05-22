/// <reference types="vite/client" />

import type React from "react";

declare module "prosekit/react/autocomplete" {
  export const AutocompleteItem: React.ComponentType<any>;
  export const AutocompleteList: React.ComponentType<any>;
  export const AutocompletePopover: React.ComponentType<any>;
  export const AutocompletePopup: React.ComponentType<any>;
}

declare module "prosekit/react/table-handle" {
  export const TableHandleColumnRoot: React.ComponentType<any>;
  export const TableHandleColumnTrigger: React.ComponentType<any>;
  export const TableHandleColumnMenuRoot: React.ComponentType<any>;
  export const TableHandleColumnMenuTrigger: React.ComponentType<any>;
  export const TableHandlePopoverContent: React.ComponentType<any>;
  export const TableHandlePopoverItem: React.ComponentType<any>;
  export const TableHandleRowRoot: React.ComponentType<any>;
  export const TableHandleRowTrigger: React.ComponentType<any>;
  export const TableHandleRowMenuTrigger: React.ComponentType<any>;
  export const TableHandleRoot: React.ComponentType<any>;
}
