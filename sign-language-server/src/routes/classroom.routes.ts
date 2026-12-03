import { randomBytes } from "crypto";
import { Router } from "express";
import prisma from "../config/prisma";
import { authenticate, AuthedRequest, requireRole } from "../middleware/auth.middleware";
import { generalLimiter } from "../middleware/rateLimiters";

const router = Router();
router.use(authenticate);

function userId(req: AuthedRequest): number | null {
  return typeof req.user?.id === "number" ? req.user.id : null;
}

function progress(total: number, completed: number) {
  return total ? Math.round((completed / total) * 100) : 0;
}

router.get("/", async (req: AuthedRequest, res) => {
  try {
    const id = userId(req);
    if (!id) return res.status(403).json({ success: false, error: "A registered account is required" });
    const where = req.user?.role === "TEACHER"
      ? { teacherId: id }
      : {
          id: {
            in: (
              await prisma.classEnrollment.findMany({
                where: { studentId: id },
                select: { classroomId: true },
              })
            ).map(({ classroomId }) => classroomId),
          },
        };
    const classrooms = await prisma.classroom.findMany({
      where,
      include: {
        students: {
          where: req.user?.role === "TEACHER" ? undefined : { studentId: id },
          include: { student: { select: { id: true, name: true } } },
          orderBy: { joinedAt: "asc" },
        },
        activities: {
          where: req.user?.role === "TEACHER" ? undefined : { availableAt: { lte: new Date() } },
          include: {
            gestures: { include: { gesture: { select: { id: true, word: true } } } },
            attempts: {
              where: req.user?.role === "TEACHER" ? undefined : { studentId: id },
              select: { studentId: true, gestureId: true, completedAt: true },
            },
            verifications: {
              where: req.user?.role === "TEACHER" ? undefined : { studentId: id },
              select: { studentId: true },
            },
          },
          orderBy: { createdAt: "desc" },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    return res.json({ success: true, classrooms, currentStudentId: id });
  } catch (error) {
    console.error("List classrooms error:", error);
    return res.status(500).json({ success: false, error: "Could not load classrooms" });
  }
});

router.get("/invites/:joinCode", requireRole("STUDENT"), async (req: AuthedRequest, res) => {
  const rawJoinCode = req.params.joinCode;
  const joinCode = typeof rawJoinCode === "string" ? rawJoinCode.trim().toUpperCase() : "";
  const studentId = userId(req);
  if (!joinCode || !studentId) {
    return res.status(400).json({ success: false, error: "A valid class invite is required" });
  }
  try {
    const classroom = await prisma.classroom.findUnique({
      where: { joinCode },
      select: {
        id: true,
        name: true,
        teacher: { select: { name: true } },
      },
    });
    if (!classroom) return res.status(404).json({ success: false, error: "Class invite was not found" });

    const enrollment = await prisma.classEnrollment.findUnique({
      where: {
        classroomId_studentId: {
          classroomId: classroom.id,
          studentId,
        },
      },
      select: { classroomId: true },
    });
    return res.json({ success: true, classroom, alreadyJoined: Boolean(enrollment) });
  } catch (error) {
    console.error("Preview classroom invite error:", error);
    return res.status(500).json({ success: false, error: "Could not load this class invite" });
  }
});

router.get("/gestures", requireRole("TEACHER"), async (_req, res) => {
  try {
    const gestures = await prisma.gesture.findMany({
      where: { isActive: true, samples: { some: { isActive: true, language: "FSL" } } },
      select: { id: true, word: true, language: true },
      orderBy: { word: "asc" },
    });
    return res.json({ success: true, gestures });
  } catch (error) {
    console.error("List classroom gestures error:", error);
    return res.status(500).json({ success: false, error: "Could not load FSL gestures" });
  }
});

router.get("/students/search", requireRole("TEACHER"), generalLimiter, async (req, res) => {
  const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (!query || query.length > 100) {
    return res.status(400).json({ success: false, error: "Enter a student name or ID of at most 100 characters" });
  }

  if (/^\d+$/.test(query) && !Number.isSafeInteger(Number(query))) {
    return res.status(400).json({ success: false, error: "Enter a valid student ID" });
  }

  try {
    const students = /^\d+$/.test(query)
      ? await prisma.user.findMany({
          where: { id: Number(query), role: "STUDENT" },
          select: { id: true, name: true },
          take: 8,
        })
      : query.length >= 2
        ? await prisma.user.findMany({
            where: {
              role: "STUDENT",
              name: { contains: query, mode: "insensitive" },
            },
            select: { id: true, name: true },
            orderBy: { name: "asc" },
            take: 8,
          })
        : [];

    return res.json({ success: true, students });
  } catch (error) {
    console.error("Search classroom students error:", error);
    return res.status(500).json({ success: false, error: "Could not search students" });
  }
});

router.post("/", requireRole("TEACHER"), async (req: AuthedRequest, res) => {
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  const teacherId = userId(req);
  if (!name || name.length > 100 || !teacherId) {
    return res.status(400).json({ success: false, error: "A class name of 1–100 characters is required" });
  }
  try {
    const classroom = await prisma.classroom.create({
      data: {
        name,
        teacherId,
        joinCode: randomBytes(5).toString("hex").toUpperCase(),
      },
    });
    return res.status(201).json({ success: true, classroom });
  } catch (error) {
    console.error("Create classroom error:", error);
    return res.status(500).json({ success: false, error: "Could not create class" });
  }
});

router.delete("/:classroomId", requireRole("TEACHER"), async (req: AuthedRequest, res) => {
  const classroomId = Number(req.params.classroomId);
  const teacherId = userId(req);
  if (!Number.isSafeInteger(classroomId) || classroomId < 1 || !teacherId) {
    return res.status(400).json({ success: false, error: "A valid class is required" });
  }
  try {
    const result = await prisma.$transaction(async (tx) => {
      const classroom = await tx.classroom.findFirst({
        where: { id: classroomId, teacherId },
        select: { id: true },
      });
      if (!classroom) return "not-found";

      const [attemptCount, verificationCount] = await Promise.all([
        tx.practiceAttempt.count({ where: { activity: { classroomId } } }),
        tx.practiceVerification.count({ where: { activity: { classroomId } } }),
      ]);
      if (attemptCount || verificationCount) return "has-progress";

      const deleted = await tx.classroom.deleteMany({
        where: { id: classroomId, teacherId },
      });
      return deleted.count ? "deleted" : "not-found";
    }, { isolationLevel: "Serializable" });
    if (result === "not-found") return res.status(404).json({ success: false, error: "Class not found" });
    if (result === "has-progress") {
      return res.status(409).json({ success: false, error: "This class has student progress and cannot be deleted" });
    }
    return res.json({ success: true });
  } catch (error) {
    console.error("Delete classroom error:", error);
    return res.status(500).json({ success: false, error: "Could not delete class" });
  }
});

router.post("/join", requireRole("STUDENT"), async (req: AuthedRequest, res) => {
  const code = typeof req.body?.joinCode === "string" ? req.body.joinCode.trim().toUpperCase() : "";
  const studentId = userId(req);
  if (!code || !studentId) {
    return res.status(400).json({ success: false, error: "A class join code is required" });
  }
  try {
    const classroom = await prisma.classroom.findUnique({ where: { joinCode: code } });
    if (!classroom) return res.status(404).json({ success: false, error: "Class join link or code was not found" });
    await prisma.classEnrollment.upsert({
      where: { classroomId_studentId: { classroomId: classroom.id, studentId } },
      create: { classroomId: classroom.id, studentId },
      update: {},
    });
    return res.json({ success: true, classroom: { id: classroom.id, name: classroom.name } });
  } catch (error) {
    console.error("Join classroom error:", error);
    return res.status(500).json({ success: false, error: "Could not join this class" });
  }
});

router.post("/:classroomId/students", requireRole("TEACHER"), async (req: AuthedRequest, res) => {
  const classroomId = Number(req.params.classroomId);
  const studentId = Number(req.body?.studentId);
  const teacherId = userId(req);
  if (!Number.isSafeInteger(classroomId) || classroomId < 1 || !Number.isSafeInteger(studentId) || studentId < 1) {
    return res.status(400).json({ success: false, error: "Enter a valid student ID" });
  }
  try {
    const classroom = await prisma.classroom.findFirst({ where: { id: classroomId, teacherId: teacherId ?? -1 } });
    if (!classroom) return res.status(404).json({ success: false, error: "Class not found" });
    const student = await prisma.user.findFirst({ where: { id: studentId, role: "STUDENT" }, select: { id: true, name: true } });
    if (!student) return res.status(404).json({ success: false, error: "No student has that ID" });
    await prisma.classEnrollment.upsert({
      where: { classroomId_studentId: { classroomId, studentId } },
      create: { classroomId, studentId },
      update: {},
    });
    return res.json({ success: true, student });
  } catch (error) {
    console.error("Add student to classroom error:", error);
    return res.status(500).json({ success: false, error: "Could not add student" });
  }
});

router.delete("/:classroomId/students/:studentId", requireRole("TEACHER"), async (req: AuthedRequest, res) => {
  const classroomId = Number(req.params.classroomId);
  const studentId = Number(req.params.studentId);
  const teacherId = userId(req);
  if (
    !Number.isSafeInteger(classroomId) ||
    classroomId < 1 ||
    !Number.isSafeInteger(studentId) ||
    studentId < 1 ||
    !teacherId
  ) {
    return res.status(400).json({ success: false, error: "Enter a valid class and student ID" });
  }
  try {
    const classroom = await prisma.classroom.findFirst({
      where: { id: classroomId, teacherId },
      select: { id: true },
    });
    if (!classroom) return res.status(404).json({ success: false, error: "Class not found" });

    const result = await prisma.$transaction(async (tx) => {
      const [attemptCount, verificationCount] = await Promise.all([
        tx.practiceAttempt.count({ where: { studentId, activity: { classroomId } } }),
        tx.practiceVerification.count({ where: { studentId, activity: { classroomId } } }),
      ]);
      if (attemptCount || verificationCount) return "has-progress";

      const removed = await tx.classEnrollment.deleteMany({
        where: { classroomId, studentId },
      });
      return removed.count ? "removed" : "not-enrolled";
    }, { isolationLevel: "Serializable" });
    if (result === "has-progress") {
      return res.status(409).json({ success: false, error: "A student with saved progress cannot be removed from this class" });
    }
    if (result === "not-enrolled") {
      return res.status(404).json({ success: false, error: "Student is not enrolled in this class" });
    }
    return res.json({ success: true });
  } catch (error) {
    console.error("Remove student from classroom error:", error);
    return res.status(500).json({ success: false, error: "Could not remove student from class" });
  }
});

router.post("/:classroomId/activities", requireRole("TEACHER"), async (req: AuthedRequest, res) => {
  const classroomId = Number(req.params.classroomId);
  const teacherId = userId(req);
  const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
  const rawAvailableAt = req.body?.availableAt;
  const rawDueAt = req.body?.dueAt;
  const requestedGestureIds: unknown = req.body?.gestureIds;
  const validAvailableAt =
    rawAvailableAt === undefined ||
    (typeof rawAvailableAt === "string" && rawAvailableAt.trim().length > 0);
  const validDueAt =
    rawDueAt === undefined ||
    (typeof rawDueAt === "string" && rawDueAt.trim().length > 0);
  const availableAt =
    typeof rawAvailableAt === "string" && rawAvailableAt.trim()
      ? new Date(rawAvailableAt)
      : new Date();
  const dueAt =
    typeof rawDueAt === "string" && rawDueAt.trim()
      ? new Date(rawDueAt)
      : null;
  const gestureIds: number[] = Array.isArray(requestedGestureIds)
    ? [...new Set(requestedGestureIds.filter(
        (id): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0,
      ))]
    : [];
  if (
    !Number.isSafeInteger(classroomId) ||
    classroomId < 1 ||
    !title ||
    title.length > 120 ||
    gestureIds.length === 0 ||
    gestureIds.length > 50 ||
    !validAvailableAt ||
    !Number.isFinite(availableAt.getTime()) ||
    !validDueAt ||
    (dueAt && (!Number.isFinite(dueAt.getTime()) || dueAt <= availableAt))
  ) {
    return res.status(400).json({ success: false, error: "Add an activity title, select 1–50 gestures, and choose valid release and due times (the due time must be after release)" });
  }
  try {
    const classroom = await prisma.classroom.findFirst({ where: { id: classroomId, teacherId: teacherId ?? -1 } });
    if (!classroom) return res.status(404).json({ success: false, error: "Class not found" });
    const activeGestures = await prisma.gesture.count({
      where: {
        id: { in: gestureIds },
        isActive: true,
        samples: { some: { isActive: true, language: "FSL" } },
      },
    });
    if (activeGestures !== gestureIds.length) {
      return res.status(400).json({ success: false, error: "One or more selected gestures are unavailable" });
    }
    const activity = await prisma.learningActivity.create({
      data: {
        classroomId,
        title,
        availableAt,
        dueAt,
        gestures: { create: gestureIds.map((gestureId: number) => ({ gestureId })) },
      },
      include: { gestures: { include: { gesture: { select: { id: true, word: true } } } } },
    });
    return res.status(201).json({ success: true, activity });
  } catch (error) {
    console.error("Create learning activity error:", error);
    return res.status(500).json({ success: false, error: "Could not create activity" });
  }
});

router.delete("/:classroomId/activities/:activityId", requireRole("TEACHER"), async (req: AuthedRequest, res) => {
  const classroomId = Number(req.params.classroomId);
  const activityId = Number(req.params.activityId);
  const teacherId = userId(req);
  if (
    !Number.isSafeInteger(classroomId) ||
    classroomId < 1 ||
    !Number.isSafeInteger(activityId) ||
    activityId < 1 ||
    !teacherId
  ) {
    return res.status(400).json({ success: false, error: "Enter a valid class and activity ID" });
  }
  try {
    const classroom = await prisma.classroom.findFirst({
      where: { id: classroomId, teacherId },
      select: { id: true },
    });
    if (!classroom) return res.status(404).json({ success: false, error: "Class not found" });

    const result = await prisma.$transaction(async (tx) => {
      const activity = await tx.learningActivity.findFirst({
        where: { id: activityId, classroomId },
        select: { id: true },
      });
      if (!activity) return "not-found";

      const [attemptCount, verificationCount] = await Promise.all([
        tx.practiceAttempt.count({ where: { activityId } }),
        tx.practiceVerification.count({ where: { activityId } }),
      ]);
      if (attemptCount || verificationCount) return "has-progress";

      const deleted = await tx.learningActivity.deleteMany({
        where: { id: activityId, classroomId },
      });
      return deleted.count ? "deleted" : "not-found";
    }, { isolationLevel: "Serializable" });
    if (result === "not-found") return res.status(404).json({ success: false, error: "Activity not found in this class" });
    if (result === "has-progress") {
      return res.status(409).json({ success: false, error: "This activity has student progress and cannot be deleted" });
    }
    return res.json({ success: true });
  } catch (error) {
    console.error("Delete learning activity error:", error);
    return res.status(500).json({ success: false, error: "Could not delete activity" });
  }
});

router.get("/activities/:activityId", async (req: AuthedRequest, res) => {
  const activityId = Number(req.params.activityId);
  const studentId = userId(req);
  if (!studentId || !Number.isSafeInteger(activityId) || activityId < 1) {
    return res.status(400).json({ success: false, error: "A valid activity is required" });
  }
  try {
    const activity = await prisma.learningActivity.findFirst({
      where: {
        id: activityId,
        availableAt: req.user?.role === "TEACHER" ? undefined : { lte: new Date() },
      },
      include: {
        gestures: { include: { gesture: { select: { id: true, word: true } } } },
        attempts: { where: { studentId }, select: { gestureId: true, completedAt: true } },
      },
    });
    if (!activity) return res.status(404).json({ success: false, error: "Activity not found" });
    const hasAccess = req.user?.role === "TEACHER"
      ? await prisma.classroom.findFirst({
          where: { id: activity.classroomId, teacherId: studentId },
          select: { id: true },
        })
      : await prisma.classEnrollment.findUnique({
          where: {
            classroomId_studentId: {
              classroomId: activity.classroomId,
              studentId,
            },
          },
          select: { classroomId: true },
        });
    if (!hasAccess) return res.status(404).json({ success: false, error: "Activity not found" });
    const completedGestureIds = activity.attempts.map((attempt) => attempt.gestureId);
    return res.json({
      success: true,
      activity,
      completedGestureIds,
      progress: progress(activity.gestures.length, completedGestureIds.length),
    });
  } catch (error) {
    console.error("Load learning activity error:", error);
    return res.status(500).json({ success: false, error: "Could not load activity" });
  }
});

export default router;
