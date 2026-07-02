import { describe, expect, it } from "vitest";

import { normalizeLanguageCode } from "./localization";

describe("localization", () => {
  it("normalizes supported language codes", () => {
    expect(normalizeLanguageCode("es")).toBe("es");
    expect(normalizeLanguageCode("zh-Hans")).toBe("zh-Hans");
    expect(normalizeLanguageCode("es-419")).toBe("es");
    expect(normalizeLanguageCode("unknown")).toBe("en");
  });
});
