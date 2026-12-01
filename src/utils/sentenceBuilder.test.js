import assert from "node:assert/strict";
import test from "node:test";
import { buildSmartSentence, isKnownWord } from "./sentenceBuilder.ts";

test("forms everyday requests from registered gesture tokens", () => {
  assert.equal(buildSmartSentence(["I", "need", "medicine"]), "I need medicine.");
  assert.equal(
    buildSmartSentence(["I", "want", "eat", "food"]),
    "I want to eat food.",
  );
});

test("forms location questions and includes place/time context", () => {
  assert.equal(
    buildSmartSentence(["where", "hospital"]),
    "Where is the hospital?",
  );
  assert.equal(
    buildSmartSentence(["you", "go", "school", "tomorrow"]),
    "You go to school tomorrow.",
  );
});

test("adds feelings and time vocabulary to sentence composition", () => {
  assert.equal(
    buildSmartSentence(["I", "feel", "tired", "today"]),
    "I feel tired today.",
  );
});

test("composes common Tagalog glosses into the same English sentence frame", () => {
  assert.equal(
    buildSmartSentence(["ako", "kailangan", "tubig"]),
    "I need water.",
  );
  assert.equal(
    buildSmartSentence(["saan", "ospital"]),
    "Where is the hospital?",
  );
});

test("recognizes the expanded vocabulary registry", () => {
  assert.equal(isKnownWord("jeepney"), true);
  assert.equal(isKnownWord("worried"), true);
  assert.equal(isKnownWord("nanay"), true);
  assert.equal(isKnownWord("seven"), true);
});
