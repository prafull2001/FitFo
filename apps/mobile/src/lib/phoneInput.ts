/** Country-aware phone input for auth — uses libphonenumber-js for E.164 + validation. */

import {
  parsePhoneNumberFromString,
  type CountryCode,
} from "libphonenumber-js";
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

function asCountryCode(code: string): CountryCode {
  return code.toUpperCase() as CountryCode;
}

function toInternationalInput(raw: string): string | null {
  const trimmed = raw.trim();
  const compact = trimmed.replace(/[\s-]/g, "");
  if (trimmed.startsWith("+")) {
    return `+${trimmed.slice(1).replace(/\D/g, "")}`;
  }
  if (/^00\d/.test(compact)) {
    return `+${compact.replace(/\D/g, "").replace(/^00/, "")}`;
  }
  return null;
}

/** Build E.164 from local or international input using the selected ISO country. */
export function toE164(raw: string, countryCode: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "";
  }

  const international = toInternationalInput(trimmed);
  const parsed = international
    ? parsePhoneNumberFromString(international)
    : parsePhoneNumberFromString(trimmed, asCountryCode(countryCode));

  if (parsed?.isValid()) {
    return parsed.format("E.164");
  }
  if (parsed) {
    return parsed.number;
  }

  if (international) {
    return international;
  }

  const digits = trimmed.replace(/\D/g, "");
  const dial = countryByCode(countryCode).dial;
  return digits ? `+${dial}${digits}` : "";
}

export function isValidPhoneNumber(raw: string, countryCode: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) {
    return false;
  }

  const international = toInternationalInput(trimmed);
  const parsed = international
    ? parsePhoneNumberFromString(international)
    : parsePhoneNumberFromString(trimmed, asCountryCode(countryCode));

  return parsed?.isValid() ?? false;
}

export function phoneValidationMessage(
  raw: string,
  countryCode: string,
): string | null {
  if (!raw.trim()) {
    return "Enter your phone number.";
  }
  if (!isValidPhoneNumber(raw, countryCode)) {
    const country = countryByCode(countryCode);
    return `Enter a valid phone number for ${country.name}.`;
  }
  return null;
}

export function isValidE164(value: string): boolean {
  const parsed = parsePhoneNumberFromString(value);
  return parsed?.isValid() ?? false;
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

  const international = toInternationalInput(raw);
  if (international) {
    const parsed = parsePhoneNumberFromString(international);
    if (parsed?.country) {
      return {
        countryCode: parsed.country,
        localNumber: parsed.nationalNumber,
      };
    }

    const digits = international.slice(1);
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
  if (countryCode === "PH") {
    return "917 123 4567";
  }
  if (countryCode === "US" || countryCode === "CA") {
    return "(555) 000-0000";
  }
  const country = countryByCode(countryCode);
  return `+${country.dial} …`;
}
