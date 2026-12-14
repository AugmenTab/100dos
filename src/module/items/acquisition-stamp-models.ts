import { ACQUISITION_STAMP_DEFAULT_COST } from "./acquisition-stamp.js";

// The data models of the two Acquisition Stamps (acquisition-stamp.ts):
// one shared schema, differing only in the default cost.

function acquisitionStampSchema(initial: number) {
  const { NumberField } = foundry.data.fields;
  return {
    xpCost: new NumberField({ required: true, nullable: false, initial, integer: true, min: 0 }),
  };
}

export class LanguageStampDataModel extends foundry.abstract.TypeDataModel {
  static override defineSchema() {
    return acquisitionStampSchema(ACQUISITION_STAMP_DEFAULT_COST.language);
  }
}

export class FactionTrainingStampDataModel extends foundry.abstract.TypeDataModel {
  static override defineSchema() {
    return acquisitionStampSchema(ACQUISITION_STAMP_DEFAULT_COST.factionTraining);
  }
}
