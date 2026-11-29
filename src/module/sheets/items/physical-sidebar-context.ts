import { BREAKPOINT_CONDITIONS, breakpointCondition, type Breakpoints } from "../../items/breakpoints.js";

// What the Item sheet sidebar needs beyond the Item's own fields to show
// a physical Item's shared properties. Pure, so the browser tier renders
// the sidebar from the same context the sheet uses.
export type PhysicalSidebarContext = {
  quantityEditable: boolean;
  hasAssembled: boolean;
  // Which parts the assembled figures include, by type.
  assembledHintKey: string | null;
  breakpoints: { value: number; max: number; conditionKey: string } | null;
};

export function physicalSidebarContext(type: string, system: object): PhysicalSidebarContext {
  const data = system as { quantity?: unknown; weight?: { assembled?: unknown }; breakpoints?: Breakpoints };
  const hasAssembled = typeof data.weight?.assembled === "number";
  return {
    quantityEditable: typeof data.quantity === "number",
    hasAssembled,
    assembledHintKey: !hasAssembled ? null : type === "magazine" ? "DOS100.physical.assembledHintMagazine" : "DOS100.physical.assembledHint",
    breakpoints: data.breakpoints
      ? { value: data.breakpoints.value, max: data.breakpoints.max, conditionKey: BREAKPOINT_CONDITIONS[breakpointCondition(data.breakpoints)] }
      : null,
  };
}
