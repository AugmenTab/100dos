import { BREAKPOINT_CONDITIONS, breakpointCondition, type Breakpoints } from "../../items/breakpoints.js";

// What the Item sheet sidebar needs beyond the Item's own fields to show
// a physical Item's shared properties. Pure, so the browser tier renders
// the sidebar from the same context the sheet uses.
export type PhysicalSidebarContext = {
  quantityEditable: boolean;
  hasAssembled: boolean;
  breakpoints: { value: number; max: number; conditionKey: string } | null;
};

export function physicalSidebarContext(system: object): PhysicalSidebarContext {
  const data = system as { quantity?: unknown; weight?: { assembled?: unknown }; breakpoints?: Breakpoints };
  return {
    quantityEditable: typeof data.quantity === "number",
    hasAssembled: typeof data.weight?.assembled === "number",
    breakpoints: data.breakpoints
      ? { value: data.breakpoints.value, max: data.breakpoints.max, conditionKey: BREAKPOINT_CONDITIONS[breakpointCondition(data.breakpoints)] }
      : null,
  };
}
