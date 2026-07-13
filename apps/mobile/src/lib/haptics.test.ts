import { describe, expect, it } from "vitest";

import { shouldFireHaptic } from "./hapticsDebounce";

describe("shouldFireHaptic", () => {
  it("debounces repeated fires of the same kind", () => {
    expect(shouldFireHaptic("setLogged", 1_000)).toBe(true);
    expect(shouldFireHaptic("setLogged", 1_050)).toBe(false);
    expect(shouldFireHaptic("setLogged", 1_200)).toBe(true);
  });

  it("allows different kinds within the same window", () => {
    expect(shouldFireHaptic("setLogged", 2_000)).toBe(true);
    expect(shouldFireHaptic("restComplete", 2_010)).toBe(true);
  });
});
