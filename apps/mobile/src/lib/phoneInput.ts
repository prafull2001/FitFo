/** Country-aware phone input for auth — mirrors web presale E.164 building. */

import { getLocales } from "expo-localization";

import {
  PHONE_COUNTRIES,
  type PhoneCountry,
} from "./phoneCountries";

export type Country = PhoneCountry;

export { PHONE_COUNTRIES };

export const DEFAULT_PHONE_COUNTRY: Country = PHONE_COUNTRIES[0];

export function countryByCode(code: string): Country {
  return PHONE_COUNTRIES.find((entry) => entry.code === code) ?? DEFAULT_PHONE_COUNTRY;
}

/** Default auth country from device region (AU for Australia, LY for Libya, etc.). */
export function getDefaultPhoneCountryCode(): string {
  try {
    const region = getLocales()[0]?.regionCode?.trim().toUpperCase();
    if (region && PHONE_COUNTRIES.some((entry) => entry.code === region)) {
      return region;
    }
  } catch {
    // expo-localization unavailable in tests
  }
  return DEFAULT_PHONE_COUNTRY.code;
}

function fixDuplicateCountryCode(e164: string): string {
  const digits = e164.startsWith("+") ? e164.slice(1) : e164;
  if (digits.length === 12 && digits.startsWith("11")) {
    return `+1${digits.slice(2)}`;
  }
  return e164.startsWith("+") ? e164 : `+${digits}`;
}

export function toE164(raw: string, dial: string): string {
  const trimmed = raw.trim();
  const compact = trimmed.replace(/[\s-]/g, "");
  if (trimmed.startsWith("+")) {
    return fixDuplicateCountryCode(`+${trimmed.slice(1).replace(/\D/g, "")}`);
  }
  if (/^00\d/.test(compact)) {
    return fixDuplicateCountryCode(
      `+${compact.replace(/\D/g, "").replace(/^00/, "")}`,
    );
  }
  let digits = trimmed.replace(/\D/g, "");
  if (dial && digits.startsWith(dial) && digits.length > dial.length + 6) {
    digits = digits.slice(dial.length);
  }
  if (dial === "1" && digits.length === 11 && digits.startsWith("1")) {
    digits = digits.slice(1);
  }
  if (dial === "61" && digits.startsWith("0") && digits.length === 10) {
    digits = digits.slice(1);
  }
  if (!trimmed.startsWith("+") && !/^00\d/.test(compact) && digits.startsWith("0")) {
    digits = digits.slice(1);
  }
  return fixDuplicateCountryCode(`+${dial}${digits}`);
}

export function isValidE164(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 15;
}

export function parseInitialPhone(value: string | undefined | null): {
  countryCode: string;
  localNumber: string;
} {
  const raw = (value || "").trim();
  const fallbackCountry = getDefaultPhoneCountryCode();
  if (!raw) {
    return { countryCode: fallbackCountry, localNumber: "" };
  }
  if (raw.startsWith("+") || /^00\d/.test(raw.replace(/[\s-]/g, ""))) {
    const digits = raw.startsWith("+")
      ? raw.slice(1).replace(/\D/g, "")
      : raw.replace(/\D/g, "").replace(/^00/, "");
    const sorted = [...PHONE_COUNTRIES].sort(
      (a, b) => b.dial.length - a.dial.length,
    );
    for (const country of sorted) {
      if (digits.startsWith(country.dial)) {
        let local = digits.slice(country.dial.length);
        if (local.startsWith("0")) {
          local = local.slice(1);
        }
        return { countryCode: country.code, localNumber: local };
      }
    }
    return { countryCode: fallbackCountry, localNumber: digits };
  }
  return {
    countryCode: fallbackCountry,
    localNumber: raw.replace(/\D/g, ""),
  };
}

/** Live-edit helper: switch country when user pastes +61… / +218… etc. */
export function applyPhoneInputChange(
  text: string,
  currentCountryCode: string,
): { countryCode: string; localNumber: string } {
  const trimmed = text.trim();
  if (trimmed.startsWith("+") || /^00[\d\s-]/.test(trimmed)) {
    return parseInitialPhone(trimmed);
  }
  return {
    countryCode: currentCountryCode,
    localNumber: text.replace(/[^\d\s-]/g, ""),
  };
}

export function phonePlaceholder(countryCode: string): string {
  if (countryCode === "AU") {
    return "412 345 678";
  }
  if (countryCode === "GB") {
    return "7911 123456";
  }
  if (countryCode === "LY") {
    return "91 234 5678";
  }
  if (countryCode === "US" || countryCode === "CA") {
    return "(555) 000-0000";
  }
  const country = countryByCode(countryCode);
  return `+${country.dial} …`;
}

export function phoneInputHint(countryCode: string): string {
  const country = countryByCode(countryCode);
  if (countryCode === "US" || countryCode === "CA") {
    return "US & Canada numbers — or pick another country.";
  }
  return `Using ${country.name} (+${country.dial}). Enter your local number, or paste +${country.dial}…`;
}
