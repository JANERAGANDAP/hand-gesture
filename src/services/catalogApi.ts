import { authHeaders, buildUrl } from "./api";

export interface GestureCategory {
  id: number;
  name: string;
}

export interface CatalogWord {
  id: number;
  word: string;
  wordKey: string;
  categoryId: number | null;
}

export interface GesturePhrase {
  id: number;
  name: string;
  output: string;
  steps: string[];
  categoryId: number | null;
}

export interface GesturePhraseInput {
  name: string;
  output: string;
  steps: string[];
  categoryId: number | null;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(buildUrl(`/catalog${path}`), {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...authHeaders(),
      ...init?.headers,
    },
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.success) {
    throw new Error(result.error || `Catalog request failed (${response.status})`);
  }
  return result as T;
}

export async function getGestureCatalog() {
  const [categoryResult, wordResult, phraseResult] = await Promise.all([
    request<{ categories: GestureCategory[] }>("/categories"),
    request<{ words: CatalogWord[] }>("/words"),
    request<{ phrases: GesturePhrase[] }>("/phrases"),
  ]);
  return {
    categories: categoryResult.categories,
    words: wordResult.words,
    phrases: phraseResult.phrases,
  };
}

export async function getGesturePhrases(): Promise<GesturePhrase[]> {
  const result = await request<{ phrases: GesturePhrase[] }>("/phrases");
  return result.phrases;
}

export async function saveGestureCategory(
  name: string,
  id?: number,
): Promise<GestureCategory> {
  const result = await request<{ category: GestureCategory }>(
    id === undefined ? "/categories" : `/categories/${id}`,
    {
      method: id === undefined ? "POST" : "PUT",
      body: JSON.stringify({ name }),
    },
  );
  return result.category;
}

export async function deleteGestureCategory(id: number): Promise<void> {
  await request(`/categories/${id}`, { method: "DELETE" });
}

export async function assignWordCategory(
  wordId: number,
  categoryId: number | null,
): Promise<void> {
  await request(`/words/${wordId}/category`, {
    method: "PATCH",
    body: JSON.stringify({ categoryId }),
  });
}

export async function saveGesturePhrase(
  input: GesturePhraseInput,
  id?: number,
): Promise<GesturePhrase> {
  const result = await request<{ phrase: GesturePhrase }>(
    id === undefined ? "/phrases" : `/phrases/${id}`,
    {
      method: id === undefined ? "POST" : "PUT",
      body: JSON.stringify(input),
    },
  );
  return result.phrase;
}

export async function deleteGesturePhrase(id: number): Promise<void> {
  await request(`/phrases/${id}`, { method: "DELETE" });
}
