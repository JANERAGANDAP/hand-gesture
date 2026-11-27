CREATE TABLE "GestureCategory" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "GestureCategory_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "GesturePhrase" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "output" TEXT NOT NULL,
    "steps" TEXT[] NOT NULL,
    "categoryId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "GesturePhrase_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "Gesture" ADD COLUMN "categoryId" INTEGER;

CREATE UNIQUE INDEX "GestureCategory_name_key" ON "GestureCategory"("name");
CREATE INDEX "GesturePhrase_categoryId_idx" ON "GesturePhrase"("categoryId");
CREATE INDEX "GesturePhrase_name_idx" ON "GesturePhrase"("name");
CREATE INDEX "Gesture_categoryId_idx" ON "Gesture"("categoryId");

ALTER TABLE "Gesture"
ADD CONSTRAINT "Gesture_categoryId_fkey"
FOREIGN KEY ("categoryId") REFERENCES "GestureCategory"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "GesturePhrase"
ADD CONSTRAINT "GesturePhrase_categoryId_fkey"
FOREIGN KEY ("categoryId") REFERENCES "GestureCategory"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
