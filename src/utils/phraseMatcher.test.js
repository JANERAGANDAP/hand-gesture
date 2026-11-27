import assert from "node:assert/strict";
import test from "node:test";
import { composeGesturePhrase } from "./phraseMatcher.js";

test("uses a configured output when the full ordered gesture sequence matches", () => {
  const result = composeGesturePhrase(
    ["GOOD", "morning"],
    [{ output: "Good morning!", steps: ["good", "morning"] }],
    () => "fallback",
  );

  assert.equal(result, "Good morning!");
});

test("prefers the longest matching phrase and composes remaining tokens", () => {
  const result = composeGesturePhrase(
    ["good", "morning", "hello", "thanks"],
    [
      { output: "Morning!", steps: ["good", "morning"] },
      { output: "A custom greeting", steps: ["good", "morning", "hello"] },
    ],
    (tokens) => tokens.join(" "),
  );

  assert.equal(result, "A custom greeting thanks");
});

test("keeps individual gesture sentence composition when no phrase matches", () => {
  const result = composeGesturePhrase(
    ["I", "need", "water"],
    [],
    (tokens) => tokens.join(" "),
  );

  assert.equal(result, "I need water");
});
