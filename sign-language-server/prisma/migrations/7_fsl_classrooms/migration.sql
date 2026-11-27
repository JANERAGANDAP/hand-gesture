CREATE TABLE "Classroom" (
  "id" SERIAL NOT NULL,
  "name" TEXT NOT NULL,
  "joinCode" TEXT NOT NULL,
  "teacherId" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Classroom_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ClassEnrollment" (
  "classroomId" INTEGER NOT NULL,
  "studentId" INTEGER NOT NULL,
  "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ClassEnrollment_pkey" PRIMARY KEY ("classroomId", "studentId")
);

CREATE TABLE "LearningActivity" (
  "id" SERIAL NOT NULL,
  "classroomId" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LearningActivity_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ActivityGesture" (
  "activityId" INTEGER NOT NULL,
  "gestureId" INTEGER NOT NULL,
  CONSTRAINT "ActivityGesture_pkey" PRIMARY KEY ("activityId", "gestureId")
);

CREATE TABLE "PracticeAttempt" (
  "activityId" INTEGER NOT NULL,
  "studentId" INTEGER NOT NULL,
  "gestureId" INTEGER NOT NULL,
  "completedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PracticeAttempt_pkey" PRIMARY KEY ("activityId", "studentId", "gestureId")
);

CREATE UNIQUE INDEX "Classroom_joinCode_key" ON "Classroom"("joinCode");
CREATE INDEX "Classroom_teacherId_idx" ON "Classroom"("teacherId");
CREATE INDEX "ClassEnrollment_studentId_idx" ON "ClassEnrollment"("studentId");
CREATE INDEX "LearningActivity_classroomId_idx" ON "LearningActivity"("classroomId");
CREATE INDEX "ActivityGesture_gestureId_idx" ON "ActivityGesture"("gestureId");
CREATE INDEX "PracticeAttempt_studentId_idx" ON "PracticeAttempt"("studentId");

ALTER TABLE "Classroom" ADD CONSTRAINT "Classroom_teacherId_fkey"
  FOREIGN KEY ("teacherId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClassEnrollment" ADD CONSTRAINT "ClassEnrollment_classroomId_fkey"
  FOREIGN KEY ("classroomId") REFERENCES "Classroom"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClassEnrollment" ADD CONSTRAINT "ClassEnrollment_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LearningActivity" ADD CONSTRAINT "LearningActivity_classroomId_fkey"
  FOREIGN KEY ("classroomId") REFERENCES "Classroom"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ActivityGesture" ADD CONSTRAINT "ActivityGesture_activityId_fkey"
  FOREIGN KEY ("activityId") REFERENCES "LearningActivity"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ActivityGesture" ADD CONSTRAINT "ActivityGesture_gestureId_fkey"
  FOREIGN KEY ("gestureId") REFERENCES "Gesture"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PracticeAttempt" ADD CONSTRAINT "PracticeAttempt_activityId_fkey"
  FOREIGN KEY ("activityId") REFERENCES "LearningActivity"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PracticeAttempt" ADD CONSTRAINT "PracticeAttempt_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PracticeAttempt" ADD CONSTRAINT "PracticeAttempt_gestureId_fkey"
  FOREIGN KEY ("gestureId") REFERENCES "Gesture"("id") ON DELETE CASCADE ON UPDATE CASCADE;
