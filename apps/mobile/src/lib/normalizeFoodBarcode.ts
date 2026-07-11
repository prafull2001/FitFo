/** Normalize a scanned barcode into lookup queries for FDC gtin_upc search. */
export function barcodeLookupQueries(raw: string): string[] {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return [];

  const variants = new Set<string>([digits]);
  if (digits.length === 12) {
    variants.add(`0${digits}`);
  }
  if (digits.length === 13 && digits.startsWith("0")) {
    variants.add(digits.slice(1));
  }
  return Array.from(variants);
}
