export type DrugInfo = {
  id: string;
  name: string;
  brand: string;
  manufacturer: string;
  salt: string;
  strength: string;
  form?: string; // Tablet, Capsule, Syrup...
  packSize: number;
  hsn: string;
  gstRate: number;
  schedule: "NONE" | "H" | "H1" | "X";
  mrpPaise?: number;
  inStock?: number; // base units, when known
  batches?: { qty: number; mrpPaise: number; batchNo?: string; expiry?: string }[]; // sellable batches, earliest expiry first
};

/** All medicine lookups go through this interface so a licensed data source can be swapped in. */
export interface DrugDataProvider {
  readonly name: string;
  searchByName(query: string, limit?: number): Promise<DrugInfo[]>;
  searchBySalt(salt: string, limit?: number): Promise<DrugInfo[]>;
  getById(id: string): Promise<DrugInfo | null>;
  /** Same salt + same strength; optionally only products with stock. */
  alternatives(id: string, opts?: { inStockOnly?: boolean }): Promise<DrugInfo[]>;
}
