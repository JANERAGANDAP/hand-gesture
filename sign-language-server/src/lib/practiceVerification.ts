export interface VerificationObservation {
  observedFrames: number;
  firstObservedAt: Date;
  lastObservedAt: Date;
}

const MIN_OBSERVATION_INTERVAL_MS = 600;
const MAX_OBSERVATION_GAP_MS = 5000;
const MIN_VERIFICATION_FRAMES = 3;
const MIN_VERIFICATION_DURATION_MS = 1200;

export function nextVerificationObservation(
  previous: VerificationObservation | null,
  observedAt: Date,
): VerificationObservation {
  if (
    !previous ||
    observedAt.getTime() - previous.lastObservedAt.getTime() > MAX_OBSERVATION_GAP_MS
  ) {
    return {
      observedFrames: 1,
      firstObservedAt: observedAt,
      lastObservedAt: observedAt,
    };
  }

  if (
    observedAt.getTime() - previous.lastObservedAt.getTime() <
    MIN_OBSERVATION_INTERVAL_MS
  ) {
    return previous;
  }

  return {
    observedFrames: previous.observedFrames + 1,
    firstObservedAt: previous.firstObservedAt,
    lastObservedAt: observedAt,
  };
}

export function isPracticeObservationVerified(
  observation: VerificationObservation,
): boolean {
  return (
    observation.observedFrames >= MIN_VERIFICATION_FRAMES &&
    observation.lastObservedAt.getTime() - observation.firstObservedAt.getTime() >=
      MIN_VERIFICATION_DURATION_MS
  );
}
