import { LocalProvider } from "./LocalProvider";
import { LicensedProvider } from "./LicensedProvider";
import type { DrugDataProvider } from "./types";

export function getDrugProvider(): DrugDataProvider {
  return process.env.DRUG_PROVIDER === "licensed" ? LicensedProvider : LocalProvider;
}
export type { DrugDataProvider, DrugInfo } from "./types";
