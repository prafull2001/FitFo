import {
  convertWeightValue,
  formatLoggedWeightForUnit,
  type WeightUnit,
} from "./measurementUnits";

export function formatScannedWeightForDisplay(
  weight: number,
  scannedUnit: WeightUnit,
  displayUnit: WeightUnit,
): string {
  const converted = convertWeightValue(weight, scannedUnit, displayUnit);
  return formatLoggedWeightForUnit(converted, displayUnit);
}
