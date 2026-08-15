import { readFile } from "node:fs/promises";
import { capabilitySchema, type Capability } from "../schemas/capability.js";

export const loadCapability = async (
  artifactPath: string,
): Promise<Capability> => {
  const raw = await readFile(artifactPath, "utf8");
  return capabilitySchema.parse(JSON.parse(raw));
};
