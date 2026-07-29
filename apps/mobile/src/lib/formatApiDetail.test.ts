import { coerceCoachAnswerText, formatApiDetail } from "./formatApiDetail";

describe("formatApiDetail", () => {
  it("keeps string details", () => {
    expect(formatApiDetail("Coach is down", "fallback")).toBe("Coach is down");
  });

  it("extracts FastAPI validation msgs instead of [object Object]", () => {
    expect(
      formatApiDetail(
        [
          { loc: ["body", "history", 0, "content"], msg: "Field required", type: "missing" },
          { loc: ["body", "message"], msg: "ensure this value has at least 1 characters", type: "value_error" },
        ],
        "HTTP 422",
      ),
    ).toBe("Field required. ensure this value has at least 1 characters");
  });

  it("reads message from structured detail objects", () => {
    expect(formatApiDetail({ message: "Not allowed" }, "HTTP 403")).toBe("Not allowed");
  });

  it("falls back when detail is unusable", () => {
    expect(formatApiDetail({ foo: 1 }, "HTTP 500")).toBe("HTTP 500");
    expect(formatApiDetail(null, "HTTP 500")).toBe("HTTP 500");
  });
});

describe("coerceCoachAnswerText", () => {
  it("returns strings and nested text fields", () => {
    expect(coerceCoachAnswerText("Stand tall.")).toBe("Stand tall.");
    expect(coerceCoachAnswerText({ text: "Keep knees soft." })).toBe("Keep knees soft.");
    expect(coerceCoachAnswerText({ answer: "Drive through the big toe." })).toBe(
      "Drive through the big toe.",
    );
  });

  it("never returns [object Object]", () => {
    expect(coerceCoachAnswerText({ weird: true })).toBe("");
    expect(coerceCoachAnswerText([{ a: 1 }])).toBe("");
  });
});
