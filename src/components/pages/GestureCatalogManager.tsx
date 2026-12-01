import { useCallback, useEffect, useMemo, useState } from "react";
import {
  assignWordCategory,
  deleteGestureCategory,
  deleteGesturePhrase,
  getGestureCatalog,
  saveGestureCategory,
  saveGesturePhrase,
  type CatalogWord,
  type GestureCategory,
  type GesturePhrase,
} from "../../services/catalogApi";
import {
  FSL_SENTENCE_FRAMES,
  FSL_VOCABULARY_ROADMAP,
  normalizeVocabularyWord,
} from "../../data/fslVocabularyRoadmap";

type CatalogData = Awaited<ReturnType<typeof getGestureCatalog>>;
type CatalogTab = "categories" | "phrases";

const panelStyle: React.CSSProperties = {
  padding: 18,
  border: "1px solid var(--pearl-border, #e5e7eb)",
  borderRadius: 12,
  background: "var(--pearl-surface, #fff)",
};

const inputStyle: React.CSSProperties = {
  width: "100%",
  minWidth: 0,
  padding: "10px 12px",
  border: "1px solid var(--pearl-border, #d1d5db)",
  borderRadius: 8,
  color: "var(--pearl-text, #1f2937)",
  background: "var(--pearl-bg, #fff)",
};

const actionStyle: React.CSSProperties = {
  padding: "8px 12px",
  border: "1px solid var(--pearl-border, #d1d5db)",
  borderRadius: 8,
  color: "var(--pearl-text, #1f2937)",
  background: "var(--pearl-bg, #fff)",
  cursor: "pointer",
};

export default function GestureCatalogManager() {
  const [data, setData] = useState<CatalogData>({
    categories: [],
    words: [],
    phrases: [],
  });
  const [tab, setTab] = useState<CatalogTab>("categories");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [categoryName, setCategoryName] = useState("");
  const [editingCategory, setEditingCategory] = useState<GestureCategory | null>(
    null,
  );
  const [phraseName, setPhraseName] = useState("");
  const [phraseOutput, setPhraseOutput] = useState("");
  const [phraseCategoryId, setPhraseCategoryId] = useState("");
  const [phraseSteps, setPhraseSteps] = useState<string[]>([]);
  const [nextStep, setNextStep] = useState("");
  const [editingPhrase, setEditingPhrase] = useState<GesturePhrase | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await getGestureCatalog());
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Could not load gesture catalog",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void getGestureCatalog()
      .then((catalog) => {
        if (active) setData(catalog);
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load gesture catalog",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const wordsByKey = useMemo(
    () => new Map(data.words.map((word) => [word.wordKey, word.word])),
    [data.words],
  );
  const registeredWordsByKey = useMemo(
    () =>
      new Map(
        data.words.map((word) => [
          normalizeVocabularyWord(word.wordKey),
          word,
        ]),
      ),
    [data.words],
  );

  const resetPhrase = () => {
    setEditingPhrase(null);
    setPhraseName("");
    setPhraseOutput("");
    setPhraseCategoryId("");
    setPhraseSteps([]);
    setNextStep("");
  };

  const handleSaveCategory = async () => {
    setSaving(true);
    setError("");
    try {
      await saveGestureCategory(categoryName, editingCategory?.id);
      setCategoryName("");
      setEditingCategory(null);
      await refresh();
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : "Could not save category",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCategory = async (category: GestureCategory) => {
    if (!window.confirm(`Delete "${category.name}"? Its words will become uncategorized.`)) {
      return;
    }
    setError("");
    try {
      await deleteGestureCategory(category.id);
      await refresh();
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : "Could not delete category",
      );
    }
  };

  const handleAssignCategory = async (
    word: CatalogWord,
    categoryId: string,
  ) => {
    setError("");
    try {
      await assignWordCategory(
        word.id,
        categoryId ? Number(categoryId) : null,
      );
      setData((current) => ({
        ...current,
        words: current.words.map((item) =>
          item.id === word.id
            ? { ...item, categoryId: categoryId ? Number(categoryId) : null }
            : item,
        ),
      }));
    } catch (assignError) {
      setError(
        assignError instanceof Error
          ? assignError.message
          : "Could not assign category",
      );
    }
  };

  const handleApplyVocabularyCategory = async (groupName: string) => {
    setSaving(true);
    setError("");
    try {
      let category = data.categories.find(
        (item) => item.name.toLocaleLowerCase() === groupName.toLocaleLowerCase(),
      );
      if (!category) {
        category = await saveGestureCategory(groupName);
      }
      const registeredWords = FSL_VOCABULARY_ROADMAP.find(
        (group) => group.category === groupName,
      )?.words
        .map((word) => registeredWordsByKey.get(normalizeVocabularyWord(word)))
        .filter((word): word is CatalogWord => word !== undefined) ?? [];
      await Promise.all(
        registeredWords.map((word) =>
          assignWordCategory(word.id, category.id),
        ),
      );
      await refresh();
    } catch (applyError) {
      setError(
        applyError instanceof Error
          ? applyError.message
          : "Could not apply vocabulary category",
      );
      await refresh();
    } finally {
      setSaving(false);
    }
  };

  const handleSavePhrase = async () => {
    if (phraseSteps.length < 2) {
      setError("A phrase must contain at least two gestures.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await saveGesturePhrase(
        {
          name: phraseName,
          output: phraseOutput,
          steps: phraseSteps,
          categoryId: phraseCategoryId ? Number(phraseCategoryId) : null,
        },
        editingPhrase?.id,
      );
      resetPhrase();
      await refresh();
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : "Could not save phrase",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePhrase = async (phrase: GesturePhrase) => {
    if (!window.confirm(`Delete the phrase "${phrase.name}"?`)) return;
    setError("");
    try {
      await deleteGesturePhrase(phrase.id);
      if (editingPhrase?.id === phrase.id) resetPhrase();
      await refresh();
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : "Could not delete phrase",
      );
    }
  };

  return (
    <section className="pearl-card" style={{ padding: 22, marginBottom: 24 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: 12,
          marginBottom: 16,
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: 20 }}>Gesture categories & phrases</h2>
          <p style={{ margin: "6px 0 0", color: "var(--pearl-text-muted)" }}>
            Organize registered signs and combine them into phrases without
            creating a separate recognition gesture for each phrase.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading}
          style={actionStyle}
        >
          Refresh
        </button>
      </div>

      <div
        role="tablist"
        aria-label="Gesture catalog sections"
        style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 16 }}
      >
        {(["categories", "phrases"] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            onClick={() => setTab(value)}
            style={{
              ...actionStyle,
              fontWeight: tab === value ? 700 : 400,
              borderColor:
                tab === value ? "var(--pearl-primary, #6654d9)" : undefined,
            }}
          >
            {value === "categories" ? "Categories & words" : "Combined phrases"}
          </button>
        ))}
      </div>

      {error && (
        <p role="alert" style={{ color: "#b42318", margin: "0 0 14px" }}>
          {error}
        </p>
      )}
      {loading ? (
        <p role="status">Loading gesture catalog...</p>
      ) : tab === "categories" ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))", gap: 16 }}>
          <div style={panelStyle}>
            <h3 style={{ marginTop: 0, fontSize: 16 }}>
              {editingCategory ? "Edit category" : "Add category"}
            </h3>
            <label style={{ display: "grid", gap: 6, fontSize: 14 }}>
              Category name
              <input
                value={categoryName}
                maxLength={40}
                onChange={(event) => setCategoryName(event.target.value)}
                placeholder="e.g. Colors, Letters, Greetings"
                style={inputStyle}
              />
            </label>
            <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
              <button
                type="button"
                onClick={() => void handleSaveCategory()}
                disabled={saving || !categoryName.trim()}
                style={actionStyle}
              >
                {saving ? "Saving..." : editingCategory ? "Save changes" : "Add category"}
              </button>
              {editingCategory && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingCategory(null);
                    setCategoryName("");
                  }}
                  style={actionStyle}
                >
                  Cancel
                </button>
              )}
            </div>
            <div style={{ display: "grid", gap: 8, marginTop: 18 }}>
              {data.categories.map((category) => (
                <div
                  key={category.id}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                    padding: "8px 0",
                    borderTop: "1px solid var(--pearl-border, #e5e7eb)",
                  }}
                >
                  <span>{category.name}</span>
                  <span style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      style={actionStyle}
                      onClick={() => {
                        setEditingCategory(category);
                        setCategoryName(category.name);
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      style={actionStyle}
                      onClick={() => void handleDeleteCategory(category)}
                    >
                      Delete
                    </button>
                  </span>
                </div>
              ))}
              {data.categories.length === 0 && (
                <p style={{ color: "var(--pearl-text-muted)" }}>
                  No categories yet. Add one above.
                </p>
              )}
            </div>
          </div>

          <div style={panelStyle}>
            <h3 style={{ marginTop: 0, fontSize: 16 }}>Assign categories to words</h3>
            <p style={{ color: "var(--pearl-text-muted)", fontSize: 13 }}>
              These are registered recognition words, including letters and
              multi-word signs.
            </p>
            <div style={{ display: "grid", gap: 8, maxHeight: 420, overflowY: "auto" }}>
              {data.words.map((word) => (
                <label
                  key={word.id}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "minmax(100px, 1fr) minmax(130px, 1fr)",
                    gap: 10,
                    alignItems: "center",
                    fontSize: 14,
                  }}
                >
                  <span>{word.word}</span>
                  <select
                    aria-label={`Category for ${word.word}`}
                    value={word.categoryId ?? ""}
                    onChange={(event) =>
                      void handleAssignCategory(word, event.target.value)
                    }
                    style={inputStyle}
                  >
                    <option value="">Uncategorized</option>
                    {data.categories.map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              {data.words.length === 0 && (
                <p style={{ color: "var(--pearl-text-muted)" }}>
                  Record or import gestures to categorize them here.
                </p>
              )}
            </div>
          </div>

          <div style={{ ...panelStyle, gridColumn: "1 / -1" }}>
            <h3 style={{ marginTop: 0, fontSize: 16 }}>
              Vocabulary expansion roadmap
            </h3>
            <p style={{ color: "var(--pearl-text-muted)", fontSize: 13 }}>
              Start with people, actions, places, time, feelings, questions,
              numbers, and everyday needs—not only fingerspelled letters.
              Applying a group creates its category and categorizes any matching
              words already registered. Missing gestures still need to be
              recorded before the camera can recognize them.
            </p>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))",
                gap: 10,
              }}
            >
              {FSL_VOCABULARY_ROADMAP.map((group) => {
                const registered = group.words.filter((word) =>
                  registeredWordsByKey.has(normalizeVocabularyWord(word)),
                );
                const missing = group.words.filter(
                  (word) =>
                    !registeredWordsByKey.has(normalizeVocabularyWord(word)),
                );
                return (
                  <article
                    key={group.category}
                    style={{
                      padding: 12,
                      border: "1px solid var(--pearl-border, #e5e7eb)",
                      borderRadius: 10,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 8,
                      }}
                    >
                      <strong>{group.category}</strong>
                      <span style={{ fontSize: 12, color: "var(--pearl-text-muted)" }}>
                        {registered.length}/{group.words.length} registered
                      </span>
                    </div>
                    <p style={{ margin: "8px 0", fontSize: 12 }}>
                      <strong>Next to record:</strong>{" "}
                      {missing.length > 0
                        ? missing.slice(0, 7).join(", ") +
                          (missing.length > 7 ? `, +${missing.length - 7} more` : "")
                        : "All suggested words are registered."}
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        void handleApplyVocabularyCategory(group.category)
                      }
                      disabled={saving}
                      style={actionStyle}
                    >
                      {data.categories.some(
                        (category) =>
                          category.name.toLocaleLowerCase() ===
                          group.category.toLocaleLowerCase(),
                      )
                        ? "Categorize registered words"
                        : "Create category & categorize"}
                    </button>
                  </article>
                );
              })}
            </div>
            <h4 style={{ margin: "20px 0 8px", fontSize: 15 }}>
              Sentence-building examples
            </h4>
            <p style={{ color: "var(--pearl-text-muted)", fontSize: 13 }}>
              Recognize each saved gesture in sequence, then compose the
              sentence. These examples use the English gloss and do not claim
              to represent full FSL grammar.
            </p>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))",
                gap: 8,
              }}
            >
              {FSL_SENTENCE_FRAMES.map((frame) => (
                <div
                  key={frame.sentence}
                  style={{
                    padding: 10,
                    borderRadius: 8,
                    background: "var(--pearl-bg, #f8fafc)",
                  }}
                >
                  <strong>{frame.sentence}</strong>
                  <div style={{ marginTop: 4, fontSize: 12 }}>
                    {frame.signs.join(" → ")}
                  </div>
                  <small style={{ color: "var(--pearl-text-muted)" }}>
                    {frame.purpose}
                  </small>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))", gap: 16 }}>
          <div style={panelStyle}>
            <h3 style={{ marginTop: 0, fontSize: 16 }}>
              {editingPhrase ? "Edit combined phrase" : "Create combined phrase"}
            </h3>
            <p style={{ color: "var(--pearl-text-muted)", fontSize: 13 }}>
              A phrase uses two to eight registered gestures in their
              recognition order. For example, choose “good” then “morning”.
            </p>
            <div style={{ display: "grid", gap: 10 }}>
              <label style={{ display: "grid", gap: 6, fontSize: 14 }}>
                Phrase name
                <input
                  value={phraseName}
                  onChange={(event) => setPhraseName(event.target.value)}
                  placeholder="Good morning"
                  maxLength={80}
                  style={inputStyle}
                />
              </label>
              <label style={{ display: "grid", gap: 6, fontSize: 14 }}>
                Sentence output
                <input
                  value={phraseOutput}
                  onChange={(event) => setPhraseOutput(event.target.value)}
                  placeholder="Good morning!"
                  maxLength={160}
                  style={inputStyle}
                />
              </label>
              <label style={{ display: "grid", gap: 6, fontSize: 14 }}>
                Category (optional)
                <select
                  value={phraseCategoryId}
                  onChange={(event) => setPhraseCategoryId(event.target.value)}
                  style={inputStyle}
                >
                  <option value="">No category</option>
                  {data.categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ display: "grid", gap: 6, fontSize: 14 }}>
                Add a gesture
                <select
                  value={nextStep}
                  disabled={phraseSteps.length >= 8}
                  onChange={(event) => {
                    const step = event.target.value;
                    setNextStep("");
                    if (step) setPhraseSteps((current) => [...current, step]);
                  }}
                  style={inputStyle}
                >
                  <option value="">Choose a registered word...</option>
                  {data.words.map((word) => (
                    <option key={word.id} value={word.wordKey}>
                      {word.word}
                    </option>
                  ))}
                </select>
              </label>
              <ol style={{ margin: 0, paddingLeft: 26 }}>
                {phraseSteps.map((step, index) => (
                  <li
                    key={`${step}-${index}`}
                    style={{
                      padding: "5px 0",
                      display: "flex",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <span>{wordsByKey.get(step) ?? step}</span>
                    <button
                      type="button"
                      aria-label={`Remove step ${index + 1}`}
                      onClick={() =>
                        setPhraseSteps((current) =>
                          current.filter((_, currentIndex) => currentIndex !== index),
                        )
                      }
                      style={actionStyle}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ol>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <button
                  type="button"
                  onClick={() => void handleSavePhrase()}
                  disabled={
                    saving ||
                    !phraseName.trim() ||
                    !phraseOutput.trim() ||
                    phraseSteps.length < 2
                  }
                  style={actionStyle}
                >
                  {saving ? "Saving..." : editingPhrase ? "Save changes" : "Save phrase"}
                </button>
                {editingPhrase && (
                  <button type="button" onClick={resetPhrase} style={actionStyle}>
                    Cancel editing
                  </button>
                )}
              </div>
            </div>
          </div>

          <div style={{ display: "grid", alignContent: "start", gap: 10 }}>
            {data.phrases.map((phrase) => (
              <article key={phrase.id} style={panelStyle}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: 10,
                  }}
                >
                  <div>
                    <strong>{phrase.name}</strong>
                    <div style={{ marginTop: 4 }}>{phrase.output}</div>
                    <div style={{ marginTop: 4, color: "var(--pearl-text-muted)", fontSize: 13 }}>
                      {phrase.steps
                        .map((step) => wordsByKey.get(step) ?? step)
                        .join(" → ")}
                    </div>
                    {phrase.categoryId !== null && (
                      <small style={{ color: "var(--pearl-text-muted)" }}>
                        {data.categories.find(
                          (category) => category.id === phrase.categoryId,
                        )?.name ?? ""}
                      </small>
                    )}
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      style={actionStyle}
                      onClick={() => {
                        setEditingPhrase(phrase);
                        setPhraseName(phrase.name);
                        setPhraseOutput(phrase.output);
                        setPhraseCategoryId(
                          phrase.categoryId === null
                            ? ""
                            : String(phrase.categoryId),
                        );
                        setPhraseSteps(phrase.steps);
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      style={actionStyle}
                      onClick={() => void handleDeletePhrase(phrase)}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </article>
            ))}
            {data.phrases.length === 0 && (
              <div style={panelStyle}>
                No combined phrases yet. Create one from registered gestures.
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
