import type { DrugDataProvider } from "./types";

/**
 * Stub for a licensed drug database (e.g. CIMS, Eka Care). Not implemented.
 * To plug one in: set DRUG_PROVIDER=licensed, DRUG_API_KEY and DRUG_API_BASE_URL,
 * then implement the methods below by calling the vendor's API with that key and
 * mapping the response to DrugInfo. Do not hard-code keys.
 */
const notReady = (): never => {
  throw new Error("Licensed drug provider is not configured. Set DRUG_API_KEY and DRUG_API_BASE_URL, then implement LicensedProvider.");
};

export const LicensedProvider: DrugDataProvider = {
  name: "licensed",
  async searchByName() { void process.env.DRUG_API_KEY; return notReady(); },
  async searchBySalt() { return notReady(); },
  async getById() { return notReady(); },
  async alternatives() { return notReady(); },
};
