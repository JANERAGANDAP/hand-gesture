import { Router } from "express";
import prisma from "../config/prisma";
import { generalLimiter } from "../middleware/rateLimiters";
import { authenticate, requireRole } from "../middleware/auth.middleware";
import { normalizeGestureKey } from "../utils/gestureRegistry";

const router = Router();
router.use(generalLimiter, authenticate);

function parseId(value: string | string[]): number | null {
  if (Array.isArray(value)) value = value[0] ?? "";
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function categoryName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name.length > 0 && name.length <= 40 ? name : null;
}

async function categoryNameTaken(name: string, exceptId?: number) {
  const categories = await prisma.gestureCategory.findMany({
    where: exceptId ? { id: { not: exceptId } } : undefined,
    select: { name: true },
  });
  return categories.some(
    (category) => category.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
  );
}

router.get("/categories", async (_req, res) => {
  try {
    const categories = await prisma.gestureCategory.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    });
    return res.json({ success: true, categories });
  } catch (error) {
    console.error("Could not load gesture categories:", error);
    return res.status(500).json({
      success: false,
      error: "Could not load gesture categories",
    });
  }
});

router.post("/categories", requireRole("ADMIN"), async (req, res) => {
  try {
    const name = categoryName(req.body?.name);
    if (!name) {
      return res.status(400).json({
        success: false,
        error: "Category name must be between 1 and 40 characters",
      });
    }
    if (await categoryNameTaken(name)) {
      return res.status(409).json({
        success: false,
        error: "A category with this name already exists",
      });
    }
    const category = await prisma.gestureCategory.create({ data: { name } });
    return res.status(201).json({ success: true, category });
  } catch (error) {
    console.error("Could not create gesture category:", error);
    return res.status(500).json({
      success: false,
      error: "Could not create gesture category",
    });
  }
});

router.put("/categories/:id", requireRole("ADMIN"), async (req, res) => {
  const id = parseId(req.params.id);
  if (id === null) {
    return res.status(400).json({ success: false, error: "Invalid category id" });
  }
  try {
    const name = categoryName(req.body?.name);
    if (!name) {
      return res.status(400).json({
        success: false,
        error: "Category name must be between 1 and 40 characters",
      });
    }
    const current = await prisma.gestureCategory.findUnique({ where: { id } });
    if (!current) {
      return res.status(404).json({ success: false, error: "Category not found" });
    }
    if (await categoryNameTaken(name, id)) {
      return res.status(409).json({
        success: false,
        error: "A category with this name already exists",
      });
    }
    const category = await prisma.gestureCategory.update({
      where: { id },
      data: { name },
    });
    return res.json({ success: true, category });
  } catch (error) {
    console.error("Could not update gesture category:", error);
    return res.status(500).json({
      success: false,
      error: "Could not update gesture category",
    });
  }
});

router.delete("/categories/:id", requireRole("ADMIN"), async (req, res) => {
  const id = parseId(req.params.id);
  if (id === null) {
    return res.status(400).json({ success: false, error: "Invalid category id" });
  }
  try {
    await prisma.gestureCategory.delete({ where: { id } });
    return res.json({ success: true });
  } catch (error) {
    console.error("Could not delete gesture category:", error);
    return res.status(500).json({
      success: false,
      error: "Could not delete gesture category",
    });
  }
});

router.get("/words", async (_req, res) => {
  try {
    const words = await prisma.gesture.findMany({
      where: { isActive: true },
      orderBy: { word: "asc" },
      select: {
        id: true,
        word: true,
        wordKey: true,
        categoryId: true,
      },
    });
    return res.json({ success: true, words });
  } catch (error) {
    console.error("Could not load catalog words:", error);
    return res.status(500).json({
      success: false,
      error: "Could not load catalog words",
    });
  }
});

router.patch("/words/:id/category", requireRole("ADMIN"), async (req, res) => {
  const id = parseId(req.params.id);
  if (id === null) {
    return res.status(400).json({ success: false, error: "Invalid word id" });
  }
  const rawCategoryId = req.body?.categoryId;
  const categoryId =
    rawCategoryId === null
      ? null
      : Number.isSafeInteger(rawCategoryId) && rawCategoryId > 0
        ? rawCategoryId
        : undefined;
  if (categoryId === undefined) {
    return res.status(400).json({
      success: false,
      error: "categoryId must be a positive id or null",
    });
  }
  try {
    const word = await prisma.gesture.update({
      where: { id },
      data: { categoryId },
      select: { id: true, word: true, wordKey: true, categoryId: true },
    });
    return res.json({ success: true, word });
  } catch (error) {
    console.error("Could not assign word category:", error);
    return res.status(500).json({
      success: false,
      error: "Could not assign word category",
    });
  }
});

async function parsePhraseInput(value: unknown) {
  if (!value || typeof value !== "object") {
    return { error: "Phrase details are required" } as const;
  }
  const body = value as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const output = typeof body.output === "string" ? body.output.trim() : "";
  if (!name || name.length > 80 || !output || output.length > 160) {
    return {
      error: "Phrase name (1-80 characters) and output (1-160 characters) are required",
    } as const;
  }
  if (
    !Array.isArray(body.steps) ||
    body.steps.length < 2 ||
    body.steps.length > 8 ||
    body.steps.some((step) => typeof step !== "string")
  ) {
    return { error: "A phrase must contain between 2 and 8 gesture steps" } as const;
  }
  const steps = body.steps.map((step) => normalizeGestureKey(step as string));
  if (steps.some((step) => !step)) {
    return { error: "Every phrase step must be a registered gesture" } as const;
  }
  const gestures = await prisma.gesture.findMany({
    where: { isActive: true, wordKey: { in: Array.from(new Set(steps)) } },
    select: { wordKey: true },
  });
  const registeredKeys = new Set(gestures.map((gesture) => gesture.wordKey));
  const missingStep = steps.find((step) => !registeredKeys.has(step));
  if (missingStep) {
    return {
      error: `Gesture "${missingStep}" is not registered. Record it before using it in a phrase.`,
    } as const;
  }

  const rawCategoryId = body.categoryId;
  const categoryId =
    rawCategoryId === undefined || rawCategoryId === null
      ? null
      : Number.isSafeInteger(rawCategoryId) && (rawCategoryId as number) > 0
        ? (rawCategoryId as number)
        : undefined;
  if (categoryId === undefined) {
    return { error: "Invalid phrase category" } as const;
  }
  if (
    categoryId !== null &&
    !(await prisma.gestureCategory.findUnique({ where: { id: categoryId } }))
  ) {
    return { error: "Phrase category not found" } as const;
  }
  return { data: { name, output, steps, categoryId } } as const;
}

async function phraseSequenceExists(steps: string[], exceptId?: number) {
  const phrases = await prisma.gesturePhrase.findMany({
    where: exceptId ? { id: { not: exceptId } } : undefined,
    select: { steps: true },
  });
  return phrases.some(
    (phrase) =>
      phrase.steps.length === steps.length &&
      phrase.steps.every((step, index) => step === steps[index]),
  );
}

router.get("/phrases", async (_req, res) => {
  try {
    const phrases = await prisma.gesturePhrase.findMany({
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: {
        id: true,
        name: true,
        output: true,
        steps: true,
        categoryId: true,
      },
    });
    return res.json({ success: true, phrases });
  } catch (error) {
    console.error("Could not load gesture phrases:", error);
    return res.status(500).json({
      success: false,
      error: "Could not load gesture phrases",
    });
  }
});

router.post("/phrases", requireRole("ADMIN"), async (req, res) => {
  try {
    const parsed = await parsePhraseInput(req.body);
    if ("error" in parsed) {
      return res.status(400).json({ success: false, error: parsed.error });
    }
    if (await phraseSequenceExists(parsed.data.steps)) {
      return res.status(409).json({
        success: false,
        error: "A phrase with this gesture sequence already exists",
      });
    }
    const phrase = await prisma.gesturePhrase.create({ data: parsed.data });
    return res.status(201).json({ success: true, phrase });
  } catch (error) {
    console.error("Could not create gesture phrase:", error);
    return res.status(500).json({
      success: false,
      error: "Could not create gesture phrase",
    });
  }
});

router.put("/phrases/:id", requireRole("ADMIN"), async (req, res) => {
  const id = parseId(req.params.id);
  if (id === null) {
    return res.status(400).json({ success: false, error: "Invalid phrase id" });
  }
  try {
    const parsed = await parsePhraseInput(req.body);
    if ("error" in parsed) {
      return res.status(400).json({ success: false, error: parsed.error });
    }
    const existing = await prisma.gesturePhrase.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ success: false, error: "Phrase not found" });
    }
    if (await phraseSequenceExists(parsed.data.steps, id)) {
      return res.status(409).json({
        success: false,
        error: "A phrase with this gesture sequence already exists",
      });
    }
    const phrase = await prisma.gesturePhrase.update({
      where: { id },
      data: parsed.data,
    });
    return res.json({ success: true, phrase });
  } catch (error) {
    console.error("Could not update gesture phrase:", error);
    return res.status(500).json({
      success: false,
      error: "Could not update gesture phrase",
    });
  }
});

router.delete("/phrases/:id", requireRole("ADMIN"), async (req, res) => {
  const id = parseId(req.params.id);
  if (id === null) {
    return res.status(400).json({ success: false, error: "Invalid phrase id" });
  }
  try {
    await prisma.gesturePhrase.delete({ where: { id } });
    return res.json({ success: true });
  } catch (error) {
    console.error("Could not delete gesture phrase:", error);
    return res.status(500).json({
      success: false,
      error: "Could not delete gesture phrase",
    });
  }
});

export default router;
