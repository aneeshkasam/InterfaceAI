import type { Capability } from "../schemas/capability.js";

export type Compatibility = Capability["compatibility"];
export type BusinessOutcome = Capability["businessOutcomes"][number];

export type ApplicationProfile = {
  compatibility: Compatibility;
  businessOutcomes: BusinessOutcome[];
};
