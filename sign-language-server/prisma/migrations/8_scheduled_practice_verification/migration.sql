ALTER TABLE "LearningActivity"
ADD COLUMN "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE TABLE "PracticeVerification" (
  "activityId" INTEGER NOT NULL,
  "studentId" INTEGER NOT NULL,
  "gestureId" INTEGER NOT NULL,
  "observedFrames" INTEGER NOT NULL DEFAULT 1,
  "firstObservedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastObservedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PracticeVerification_pkey" PRIMARY KEY ("activityId", "studentId", "gestureId")
);

CREATE INDEX "PracticeVerification_studentId_idx" ON "PracticeVerification"("studentId");

ALTER TABLE "PracticeVerification" ADD CONSTRAINT "PracticeVerification_activityId_fkey"
  FOREIGN KEY ("activityId") REFERENCES "LearningActivity"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PracticeVerification" ADD CONSTRAINT "PracticeVerification_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PracticeVerification" ADD CONSTRAINT "PracticeVerification_gestureId_fkey"
  FOREIGN KEY ("gestureId") REFERENCES "Gesture"("id") ON DELETE CASCADE ON UPDATE CASCADE;
