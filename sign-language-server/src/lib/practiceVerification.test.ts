import assert from "node:assert/strict";
import test from "node:test";
import {
  isPracticeObservationVerified,
  nextVerificationObservation,
} from "./practiceVerification";

test("requires multiple spaced observations over time", () => {
  const first = new Date("2026-01-01T00:00:00.000Z");
  const second = nextVerificationObservation(null, first);
  const ignoredFastSample = nextVerificationObservation(
    second,
    new Date(first.getTime() + 300),
  );
  const third = nextVerificationObservation(
    ignoredFastSample,
    new Date(first.getTime() + 750),
  );

  assert.equal(third.observedFrames, 2);
  assert.equal(isPracticeObservationVerified(third), false);

  const fourth = nextVerificationObservation(
    third,
    new Date(first.getTime() + 1500),
  );
  assert.equal(fourth.observedFrames, 3);
  assert.equal(isPracticeObservationVerified(fourth), true);
});

test("resets verification after a long recognition gap", () => {
  const first = new Date("2026-01-01T00:00:00.000Z");
  const previous = {
    observedFrames: 2,
    firstObservedAt: first,
    lastObservedAt: new Date(first.getTime() + 1000),
  };

  const next = nextVerificationObservation(
    previous,
    new Date(first.getTime() + 7000),
  );

  assert.equal(next.observedFrames, 1);
  assert.equal(next.firstObservedAt.getTime(), next.lastObservedAt.getTime());
  assert.equal(isPracticeObservationVerified(next), false);
});
