import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Link, useSearchParams } from "react-router-dom";
import { apiClient } from "../../services/api";
import { useAuth } from "../../contexts/AuthContext";
import "./ClassroomPage.css";

interface ClassGesture {
  id: number;
  word: string;
}

interface Activity {
  id: number;
  title: string;
  createdAt: string;
  availableAt: string;
  dueAt: string | null;
  gestures: { gesture: ClassGesture }[];
  attempts: { studentId: number; gestureId: number }[];
  verifications: { studentId: number }[];
}

interface Classroom {
  id: number;
  name: string;
  joinCode: string;
  students: { student: { id: number; name: string } }[];
  activities: Activity[];
}

interface GestureChoice extends ClassGesture {
  language: string;
}

interface ClassroomResponse {
  success: true;
  classrooms: Classroom[];
  currentStudentId: number;
}

interface ClassroomInviteResponse {
  success: true;
  classroom: {
    id: number;
    name: string;
    teacher: { name: string };
  };
  alreadyJoined: boolean;
}

interface PendingClassroomInvite {
  joinCode: string;
  response: ClassroomInviteResponse;
}

interface StudentSearchResult {
  id: number;
  name: string;
}

interface ActivityListProps {
  classroomId: number;
  activities: Activity[];
  filter: "recent" | "previous";
  onFilterChange: (filter: "recent" | "previous") => void;
  children: (activity: Activity) => ReactNode;
}

const RECENT_ACTIVITY_LIMIT = 3;

const StudentSearch = ({
  classroomId,
  enrolledStudentIds,
  busy,
  onAddStudent,
}: {
  classroomId: number;
  enrolledStudentIds: Set<number>;
  busy: boolean;
  onAddStudent: (studentId: number) => Promise<boolean>;
}) => {
  const [query, setQuery] = useState("");
  const [students, setStudents] = useState<StudentSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [addingStudentId, setAddingStudentId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isIdSearch = /^\d+$/.test(query.trim());

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const trimmed = query.trim();
      if (!trimmed || (!/^\d+$/.test(trimmed) && trimmed.length < 2)) {
        setStudents([]);
        setSearching(false);
        setError(null);
        return;
      }

      setSearching(true);
      setError(null);
      void apiClient
        .get<{ success: true; students: StudentSearchResult[] }>(
          `/classrooms/students/search?q=${encodeURIComponent(trimmed)}`,
        )
        .then((result) => {
          if (!cancelled) setStudents(result.students);
        })
        .catch((searchError: unknown) => {
          if (!cancelled) {
            setStudents([]);
            setError(
              searchError instanceof Error
                ? searchError.message
                : "Could not search students.",
            );
          }
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [classroomId, query]);

  const addStudent = async (studentId: number) => {
    setAddingStudentId(studentId);
    try {
      const added = await onAddStudent(studentId);
      if (added) {
        setQuery("");
        setStudents([]);
      }
    } finally {
      setAddingStudentId(null);
    }
  };

  return (
    <div className="classroom-student-search">
      <input
        className="pearl-input"
        type="search"
        aria-label={`Search students for classroom ${classroomId}`}
        placeholder="Search by student name or ID"
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
      />
      {query.trim().length > 0 && (
        <div className="classroom-student-search__results" role="status">
          {searching ? (
            <p>Searching students…</p>
          ) : error ? (
            <p className="classroom-student-search__error">{error}</p>
          ) : !isIdSearch && query.trim().length < 2 ? (
            <p>Enter at least 2 letters or a student ID.</p>
          ) : students.length === 0 ? (
            <p>No registered students match that search.</p>
          ) : (
            students.map((student) => {
              const isEnrolled = enrolledStudentIds.has(student.id);
              const isAdding = addingStudentId === student.id;
              return (
                <div className="classroom-student-search__result" key={student.id}>
                  <span className="classroom-student-search__avatar" aria-hidden="true">
                    {student.name.trim().charAt(0).toUpperCase() || "S"}
                  </span>
                  <span className="classroom-student-search__identity">
                    <strong>{student.name}</strong>
                    <small>Student ID: {student.id}</small>
                  </span>
                  <button
                    type="button"
                    disabled={busy || isEnrolled || isAdding}
                    onClick={() => void addStudent(student.id)}
                  >
                    {isEnrolled ? "Already added" : isAdding ? "Adding…" : "Add"}
                  </button>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};

const ActivityList = ({
  classroomId,
  activities,
  filter,
  onFilterChange,
  children,
}: ActivityListProps) => {
  const sortedActivities = [...activities].sort(
    (first, second) =>
      new Date(second.createdAt).getTime() - new Date(first.createdAt).getTime(),
  );
  const recentActivities = sortedActivities.slice(0, RECENT_ACTIVITY_LIMIT);
  const previousActivities = sortedActivities.slice(RECENT_ACTIVITY_LIMIT);
  const visibleActivities =
    filter === "recent" ? recentActivities : previousActivities;

  return (
    <>
      <div
        className="classroom-activity-tabs"
        role="tablist"
        aria-label={`Activity history for classroom ${classroomId}`}
      >
        <button
          type="button"
          role="tab"
          aria-selected={filter === "recent"}
          onClick={() => onFilterChange("recent")}
        >
          Recent <span>{recentActivities.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filter === "previous"}
          onClick={() => onFilterChange("previous")}
        >
          Previous <span>{previousActivities.length}</span>
        </button>
      </div>
      {visibleActivities.length === 0 ? (
        <p className="classroom-page__empty classroom-page__empty--compact">
          {filter === "previous"
            ? "Older activities will appear here after you create more than three."
            : "No activities yet. Create one above to get started."}
        </p>
      ) : (
        visibleActivities.map(children)
      )}
    </>
  );
};

const ACTIVITY_PRESETS = [
  {
    id: "greetings",
    title: "FSL greetings and courtesy",
    words: ["hello", "hi", "good morning", "goodbye", "thank you", "please", "sorry"],
  },
  {
    id: "classroom",
    title: "FSL classroom communication",
    words: ["school", "teacher", "student", "learn", "help", "book"],
  },
  {
    id: "daily",
    title: "FSL everyday needs",
    words: ["water", "eat", "drink", "home", "family", "yes", "no"],
  },
];

function normalizeGestureWord(word: string) {
  return word
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function filterGestureChoices(gestures: GestureChoice[], query: string) {
  const normalizedQuery = normalizeGestureWord(query);
  return normalizedQuery
    ? gestures.filter((gesture) =>
        normalizeGestureWord(gesture.word).includes(normalizedQuery),
      )
    : gestures;
}

function hasStudentProgress(activity: Activity) {
  return activity.attempts.length > 0 || activity.verifications.length > 0;
}

function learnerHasProgress(classroom: Classroom, studentId: number) {
  return classroom.activities.some((activity) =>
    activity.attempts.some((attempt) => attempt.studentId === studentId) ||
    activity.verifications.some((verification) => verification.studentId === studentId),
  );
}

const ClassroomPage = () => {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [studentId, setStudentId] = useState<number | null>(null);
  const [gestures, setGestures] = useState<GestureChoice[]>([]);
  const [className, setClassName] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [invitePreview, setInvitePreview] = useState<PendingClassroomInvite | null>(null);
  const [activityFilters, setActivityFilters] = useState<Record<number, "recent" | "previous">>({});
  const [activityTitles, setActivityTitles] = useState<Record<number, string>>({});
  const [selectedGestures, setSelectedGestures] = useState<Record<number, number[]>>({});
  const [gestureSearches, setGestureSearches] = useState<Record<number, string>>({});
  const [selectedPresets, setSelectedPresets] = useState<Record<number, string>>({});
  const [availableTimes, setAvailableTimes] = useState<Record<number, string>>({});
  const [dueTimes, setDueTimes] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const isTeacher = user?.role === "TEACHER";
  const pendingJoinCode = searchParams.get("join");
  const activityCount = classrooms.reduce(
    (count, classroom) => count + classroom.activities.length,
    0,
  );
  const learnerCount = classrooms.reduce(
    (count, classroom) => count + classroom.students.length,
    0,
  );
  const studentProgress = classrooms.flatMap((classroom) =>
    classroom.activities.map((activity) => {
      const completed = activity.attempts.filter(
        (attempt) => attempt.studentId === studentId,
      ).length;
      return activity.gestures.length
        ? Math.round((completed / activity.gestures.length) * 100)
        : 0;
    }),
  );
  const studentAverageProgress = studentProgress.length
    ? Math.round(studentProgress.reduce((sum, value) => sum + value, 0) / studentProgress.length)
    : 0;
  const studentTasksToPractice = studentProgress.filter((value) => value < 100).length;

  const loadClassrooms = useCallback(async () => {
    try {
      const result = await apiClient.get<ClassroomResponse>("/classrooms");
      setClassrooms(result.classrooms);
      setStudentId(result.currentStudentId);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load classes.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(loadClassrooms);
  }, [loadClassrooms, refreshVersion]);

  useEffect(() => {
    if (!isTeacher) return;
    apiClient.get<{ success: true; gestures: GestureChoice[] }>("/classrooms/gestures")
      .then((result) => setGestures(result.gestures))
      .catch((loadError: unknown) => {
        setError(loadError instanceof Error ? loadError.message : "Could not load FSL gestures.");
      });
  }, [isTeacher]);

  const joinClass = useCallback(async (code: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await apiClient.post<{ success: true; classroom: { name: string } }>(
        "/classrooms/join",
        { joinCode: code },
      );
      setNotice(`You joined ${result.classroom.name}.`);
      setJoinCode("");
      setInvitePreview(null);
      setSearchParams({}, { replace: true });
      setRefreshVersion((version) => version + 1);
    } catch (joinError) {
      setError(joinError instanceof Error ? joinError.message : "Could not join this class.");
    } finally {
      setBusy(false);
    }
  }, [setSearchParams]);

  useEffect(() => {
    if (!pendingJoinCode || user?.role !== "STUDENT") return;

    let cancelled = false;
    apiClient
      .get<ClassroomInviteResponse>(`/classrooms/invites/${encodeURIComponent(pendingJoinCode)}`)
      .then((result) => {
        if (!cancelled) setInvitePreview({ joinCode: pendingJoinCode, response: result });
      })
      .catch((inviteError: unknown) => {
        if (!cancelled) {
          setError(inviteError instanceof Error ? inviteError.message : "Could not load this class invite.");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [pendingJoinCode, user?.role]);

  const createClass = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiClient.post("/classrooms", { name: className });
      setClassName("");
      setRefreshVersion((version) => version + 1);
      setNotice("Class created. Share its class code with your students.");
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Could not create class.");
    } finally {
      setBusy(false);
    }
  };

  const addStudent = async (classroomId: number, studentIdToAdd: number): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      const result = await apiClient.post<{ success: true; student: { name: string } }>(
        `/classrooms/${classroomId}/students`,
        { studentId: studentIdToAdd },
      );
      setNotice(`${result.student.name} was added to the class.`);
      setRefreshVersion((version) => version + 1);
      return true;
    } catch (addError) {
      setError(addError instanceof Error ? addError.message : "Could not add that student.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const deleteClassroom = async (classroom: Classroom) => {
    const confirmed = window.confirm(
      `Delete "${classroom.name}"? Classes with student progress cannot be deleted.`,
    );
    if (!confirmed) return;

    setBusy(true);
    setError(null);
    try {
      await apiClient.delete(`/classrooms/${classroom.id}`);
      setNotice(`"${classroom.name}" was deleted.`);
      setRefreshVersion((version) => version + 1);
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Could not delete this class.");
    } finally {
      setBusy(false);
    }
  };

  const removeStudent = async (classroom: Classroom, student: StudentSearchResult) => {
    const confirmed = window.confirm(
      `Remove ${student.name} from "${classroom.name}"? Their account will not be deleted.`,
    );
    if (!confirmed) return;

    setBusy(true);
    setError(null);
    try {
      await apiClient.delete(`/classrooms/${classroom.id}/students/${student.id}`);
      setNotice(`${student.name} was removed from "${classroom.name}".`);
      setRefreshVersion((version) => version + 1);
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : "Could not remove this student.");
    } finally {
      setBusy(false);
    }
  };

  const createActivity = async (classroomId: number) => {
    setBusy(true);
    setError(null);
    try {
      const localTime = availableTimes[classroomId];
      const availableAt = localTime ? new Date(localTime) : null;
      const localDueTime = dueTimes[classroomId];
      const dueAt = localDueTime ? new Date(localDueTime) : null;
      if (
        (availableAt && !Number.isFinite(availableAt.getTime())) ||
        (dueAt && (
          !Number.isFinite(dueAt.getTime()) ||
          dueAt <= (availableAt ?? new Date())
        ))
      ) {
        setError("Choose a valid due date and time after the activity release.");
        return;
      }
      await apiClient.post(`/classrooms/${classroomId}/activities`, {
        title: activityTitles[classroomId],
        gestureIds: selectedGestures[classroomId] ?? [],
        ...(availableAt ? { availableAt: availableAt.toISOString() } : {}),
        ...(dueAt ? { dueAt: dueAt.toISOString() } : {}),
      });
      setNotice(
        availableAt
          ? `Activity scheduled for ${availableAt.toLocaleString()}.`
          : "Practice activity assigned and available now.",
      );
      setActivityTitles((values) => ({ ...values, [classroomId]: "" }));
      setSelectedGestures((values) => ({ ...values, [classroomId]: [] }));
      setSelectedPresets((values) => ({ ...values, [classroomId]: "" }));
      setAvailableTimes((values) => ({ ...values, [classroomId]: "" }));
      setDueTimes((values) => ({ ...values, [classroomId]: "" }));
      setRefreshVersion((version) => version + 1);
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Could not create activity.");
    } finally {
      setBusy(false);
    }
  };

  const deleteActivity = async (classroom: Classroom, activity: Activity) => {
    const confirmed = window.confirm(
      `Delete "${activity.title}" from "${classroom.name}"? Activities with student progress cannot be deleted.`,
    );
    if (!confirmed) return;

    setBusy(true);
    setError(null);
    try {
      await apiClient.delete(`/classrooms/${classroom.id}/activities/${activity.id}`);
      setNotice(`"${activity.title}" was deleted.`);
      setRefreshVersion((version) => version + 1);
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Could not delete this activity.");
    } finally {
      setBusy(false);
    }
  };

  const dismissInvite = () => {
    setInvitePreview(null);
    setSearchParams({}, { replace: true });
  };

  const copyJoinCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setNotice("Class code copied. Students can enter it on the classroom page.");
    } catch {
      setError(`Copy this class code: ${code}`);
    }
  };

  const applyPreset = (classroomId: number, presetId: string) => {
    setSelectedPresets((values) => ({ ...values, [classroomId]: presetId }));
    const preset = ACTIVITY_PRESETS.find((candidate) => candidate.id === presetId);
    if (!preset) {
      setSelectedGestures((values) => ({ ...values, [classroomId]: [] }));
      return;
    }
    const presetWords = new Set(preset.words.map(normalizeGestureWord));
    const matchingIds = gestures
      .filter((gesture) => presetWords.has(normalizeGestureWord(gesture.word)))
      .map((gesture) => gesture.id);
    setActivityTitles((values) => ({ ...values, [classroomId]: preset.title }));
    setSelectedGestures((values) => ({ ...values, [classroomId]: matchingIds }));
  };

  return (
    <div className="classroom-page">
      <header className="classroom-page__header classroom-page__hero">
        <div>
          <p className="classroom-page__eyebrow">FSL LEARNING</p>
          <h1>{isTeacher ? "Your classrooms" : "My FSL classes"}</h1>
          <p>{isTeacher
            ? "Build sign-language practice activities and follow each learner’s progress."
            : "Practice assigned gestures and track your progress."}</p>
        </div>
        {!isTeacher && studentId !== null && (
          <div className="classroom-page__student-id">
            <span>YOUR STUDENT ID</span>
            <strong>{studentId}</strong>
          </div>
        )}
      </header>

      <section className="classroom-page__overview" aria-label="Classroom overview">
        {isTeacher ? (
          <>
            <article><span className="classroom-page__overview-icon" aria-hidden="true">▦</span><div><strong>{classrooms.length}</strong><span>Classrooms</span></div></article>
            <article><span className="classroom-page__overview-icon" aria-hidden="true">♙</span><div><strong>{learnerCount}</strong><span>Enrolled learners</span></div></article>
            <article><span className="classroom-page__overview-icon" aria-hidden="true">✓</span><div><strong>{activityCount}</strong><span>Practice activities</span></div></article>
          </>
        ) : (
          <>
            <article><span className="classroom-page__overview-icon" aria-hidden="true">▦</span><div><strong>{classrooms.length}</strong><span>Joined classes</span></div></article>
            <article><span className="classroom-page__overview-icon" aria-hidden="true">✦</span><div><strong>{studentTasksToPractice}</strong><span>Activities to practice</span></div></article>
            <article><span className="classroom-page__overview-icon" aria-hidden="true">↗</span><div><strong>{studentAverageProgress}%</strong><span>Average progress</span></div></article>
          </>
        )}
      </section>

      {error && <p className="classroom-page__message classroom-page__message--error" role="alert">{error}</p>}
      {notice && <p className="classroom-page__message classroom-page__message--success" role="status">{notice}</p>}

      {isTeacher ? (
        <>
          <form className="classroom-page__create-class" onSubmit={createClass}>
            <label>
              <span>Create a classroom</span>
              <input
                className="pearl-input"
                maxLength={100}
                placeholder="e.g. FSL Beginners"
                required
                value={className}
                onChange={(event) => setClassName(event.currentTarget.value)}
              />
            </label>
            <button type="submit" disabled={busy || !className.trim()}><span aria-hidden="true">+</span> Create class</button>
          </form>

          {loading ? <p className="classroom-page__empty">Loading your classes…</p> : classrooms.length === 0 ? (
            <div className="classroom-page__empty classroom-page__empty--illustrated">
              <span aria-hidden="true">✦</span>
              <h2>Your teaching space starts here</h2>
              <p>Create a class, invite learners, then build your first FSL practice activity.</p>
            </div>
          ) : classrooms.map((classroom) => (
            <section className="classroom-card" key={classroom.id}>
              <div className="classroom-card__heading">
                <div>
                  <p className="classroom-page__eyebrow">YOUR CLASSROOM</p>
                  <h2>{classroom.name}</h2>
                  <span className="classroom-card__student-count">{classroom.students.length} learner{classroom.students.length === 1 ? "" : "s"}</span>
                </div>
                <div className="classroom-card__invite">
                  <span className="classroom-card__join-code"><small>CLASS JOIN CODE</small><strong>{classroom.joinCode}</strong></span>
                  <button type="button" disabled={busy} onClick={() => void copyJoinCode(classroom.joinCode)}>Copy class code</button>
                  <button
                    type="button"
                    className="classroom-page__danger-button"
                    disabled={busy || classroom.activities.some(hasStudentProgress)}
                    title={classroom.activities.some(hasStudentProgress)
                      ? "Classes with student progress cannot be deleted."
                      : undefined}
                    onClick={() => void deleteClassroom(classroom)}
                  >
                    Delete class
                  </button>
                </div>
              </div>

              <div className="classroom-card__tools">
                <details className="classroom-card__tool" open={classroom.students.length === 0}>
                  <summary>
                    <span className="classroom-card__tool-icon" aria-hidden="true">♙</span>
                    <span><strong>Add learners</strong><small>Find a registered student by name or ID</small></span>
                  </summary>
                  <div className="classroom-card__tool-content">
                    <p>Search a registered student by name or exact ID. Only the name and ID appear here.</p>
                    <StudentSearch
                      classroomId={classroom.id}
                      enrolledStudentIds={new Set(classroom.students.map(({ student }) => student.id))}
                      busy={busy}
                      onAddStudent={(studentIdToAdd) => addStudent(classroom.id, studentIdToAdd)}
                    />
                  </div>
                </details>

                <details className="classroom-card__tool" open={classroom.activities.length === 0}>
                  <summary>
                    <span className="classroom-card__tool-icon" aria-hidden="true">✦</span>
                    <span><strong>Build an activity</strong><small>Choose signs and set a schedule</small></span>
                  </summary>
                  <div className="classroom-card__tool-content">
                  <label className="classroom-page__preset-label">
                    Start from a preset
                    <select
                      className="pearl-input"
                      value={selectedPresets[classroom.id] ?? ""}
                      onChange={(event) => applyPreset(classroom.id, event.currentTarget.value)}
                    >
                      <option value="">Choose a preset or build your own</option>
                      {ACTIVITY_PRESETS.map((preset) => (
                        <option key={preset.id} value={preset.id}>{preset.title}</option>
                      ))}
                    </select>
                  </label>
                  <input
                    className="pearl-input classroom-page__activity-title"
                    maxLength={120}
                    aria-label={`Activity title for ${classroom.name}`}
                    placeholder="Activity title, e.g. Everyday greetings"
                    value={activityTitles[classroom.id] ?? ""}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      setActivityTitles((values) => ({
                        ...values,
                        [classroom.id]: value,
                      }));
                    }}
                  />
                  <label className="classroom-page__gesture-search">
                    Search signs
                    <input
                      className="pearl-input"
                      type="search"
                      placeholder="Type a sign name"
                      aria-label={`Search signs for ${classroom.name} activity`}
                      value={gestureSearches[classroom.id] ?? ""}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        setGestureSearches((values) => ({
                          ...values,
                          [classroom.id]: value,
                        }));
                      }}
                    />
                  </label>
                  <div className="classroom-page__gesture-selection">
                    <strong>
                      {(selectedGestures[classroom.id] ?? []).length} selected
                    </strong>
                    <div
                      className="classroom-page__selected-gestures"
                      role="group"
                      aria-label="Selected signs"
                    >
                      {(selectedGestures[classroom.id] ?? []).map((gestureId) => {
                        const gesture = gestures.find((item) => item.id === gestureId);
                        if (!gesture) return null;
                        return (
                          <button
                            type="button"
                            key={gesture.id}
                            aria-label={`Remove ${gesture.word} from activity`}
                            onClick={() => setSelectedGestures((values) => ({
                              ...values,
                              [classroom.id]: (values[classroom.id] ?? []).filter(
                                (id) => id !== gesture.id,
                              ),
                            }))}
                          >
                            {gesture.word} <span aria-hidden="true">×</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="classroom-page__gesture-list">
                    {filterGestureChoices(
                      gestures,
                      gestureSearches[classroom.id] ?? "",
                    ).map((gesture) => (
                      <label key={gesture.id}>
                        <input
                          type="checkbox"
                          checked={(selectedGestures[classroom.id] ?? []).includes(gesture.id)}
                          onChange={(event) => {
                            const checked = event.currentTarget.checked;
                            setSelectedGestures((values) => ({
                              ...values,
                              [classroom.id]: checked
                                ? [...(values[classroom.id] ?? []), gesture.id]
                                : (values[classroom.id] ?? []).filter((id) => id !== gesture.id),
                            }));
                          }}
                        />
                        {gesture.word}
                      </label>
                    ))}
                    {gestures.length === 0 && <span>No active gestures are available yet.</span>}
                    {gestures.length > 0 && filterGestureChoices(
                      gestures,
                      gestureSearches[classroom.id] ?? "",
                    ).length === 0 && <span>No signs match your search.</span>}
                  </div>
                  {selectedPresets[classroom.id] && !(selectedGestures[classroom.id]?.length) && (
                    <p className="classroom-page__preset-help">No preset signs are trained yet. Select gestures manually from the list.</p>
                  )}
                  <label className="classroom-page__schedule-label">
                    Release date and time (leave blank to assign now)
                    <input
                      className="pearl-input"
                      type="datetime-local"
                      value={availableTimes[classroom.id] ?? ""}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        setAvailableTimes((values) => ({
                          ...values,
                          [classroom.id]: value,
                        }));
                      }}
                    />
                  </label>
                  <label className="classroom-page__schedule-label">
                    Optional due date and time
                    <input
                      className="pearl-input"
                      type="datetime-local"
                      value={dueTimes[classroom.id] ?? ""}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        setDueTimes((values) => ({
                          ...values,
                          [classroom.id]: value,
                        }));
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={busy || !activityTitles[classroom.id]?.trim() || !(selectedGestures[classroom.id]?.length)}
                    onClick={() => void createActivity(classroom.id)}
                  >
                    <span aria-hidden="true">✦</span> {availableTimes[classroom.id] ? "Schedule activity" : "Assign activity"}
                  </button>
                  </div>
                </details>
              </div>

              <div className="classroom-card__roster">
                <div className="classroom-card__section-title">
                  <div><h3>Learner progress</h3><p>Correct signs recognized for each activity</p></div>
                  <span>{classroom.students.length} learner{classroom.students.length === 1 ? "" : "s"}</span>
                </div>
                {classroom.students.length === 0 ? <p>No students have joined this class yet.</p> : (
                  <div className="classroom-page__table-wrap">
                    <table>
                      <thead><tr><th>Student</th><th>ID</th>{classroom.activities.map((activity) => <th key={activity.id}>{activity.title}{activity.dueAt && <small className="classroom-page__deadline">Due {new Date(activity.dueAt).toLocaleDateString()}</small>}</th>)}<th>Actions</th></tr></thead>
                      <tbody>
                        {classroom.students.map(({ student }) => (
                          <tr key={student.id}>
                            <td>{student.name}</td>
                            <td>{student.id}</td>
                            {classroom.activities.map((activity) => {
                              const total = activity.gestures.length;
                              const completedGestureIds = new Set(
                                activity.attempts
                                  .filter((attempt) => attempt.studentId === student.id)
                                  .map((attempt) => attempt.gestureId),
                              );
                              const correctGestures = activity.gestures
                                .filter(({ gesture }) => completedGestureIds.has(gesture.id))
                                .map(({ gesture }) => gesture.word);
                              return (
                                <td key={activity.id}>
                                  <strong>{total ? `${Math.round(completedGestureIds.size / total * 100)}% (${completedGestureIds.size}/${total})` : "—"}</strong>
                                  <small className="classroom-page__correct-list">
                                    {correctGestures.length ? correctGestures.join(", ") : "No correct gestures yet"}
                                  </small>
                                </td>
                              );
                            })}
                            <td>
                              <button
                                type="button"
                                className="classroom-page__danger-button"
                                disabled={busy || learnerHasProgress(classroom, student.id)}
                                title={learnerHasProgress(classroom, student.id)
                                  ? "Students with saved progress cannot be removed."
                                  : undefined}
                                aria-label={`Remove ${student.name} from ${classroom.name}`}
                                onClick={() => void removeStudent(classroom, student)}
                              >
                                Remove
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="classroom-card__activities">
                <div className="classroom-card__section-title">
                  <div><h3>Activities</h3><p>Practice plans for this classroom</p></div>
                  <span>{classroom.activities.length} total</span>
                </div>
                <ActivityList
                  classroomId={classroom.id}
                  activities={classroom.activities}
                  filter={activityFilters[classroom.id] ?? "recent"}
                  onFilterChange={(filter) => setActivityFilters((filters) => ({
                    ...filters,
                    [classroom.id]: filter,
                  }))}
                >
                  {(activity) => (
                    <article key={activity.id}>
                      <strong>{activity.title}</strong>
                      <span>{activity.gestures.map(({ gesture }) => gesture.word).join(", ")}</span>
                      <div className="classroom-card__activity-schedule">
                        <small>
                          {new Date(activity.availableAt).getTime() > Date.now()
                            ? `Scheduled for ${new Date(activity.availableAt).toLocaleString()}`
                            : "Available to students"}
                        </small>
                        {activity.dueAt && <small>Due {new Date(activity.dueAt).toLocaleString()}</small>}
                      </div>
                      <button
                        type="button"
                        className="classroom-page__danger-button classroom-page__activity-delete"
                        disabled={busy || hasStudentProgress(activity)}
                        title={hasStudentProgress(activity)
                          ? "Activities with student progress cannot be deleted."
                          : undefined}
                        aria-label={`Delete ${activity.title}`}
                        onClick={() => void deleteActivity(classroom, activity)}
                      >
                        Delete
                      </button>
                    </article>
                  )}
                </ActivityList>
              </div>
            </section>
          ))}
        </>
      ) : (
        <>
          {pendingJoinCode && (
            <section className="classroom-page__invite-preview" aria-live="polite">
              {invitePreview?.joinCode === pendingJoinCode ? (
                <>
                  <div>
                    <p className="classroom-page__eyebrow">CLASS INVITATION</p>
                    <h2>{invitePreview.response.classroom.name}</h2>
                    <p>Invited by {invitePreview.response.classroom.teacher.name}</p>
                  </div>
                  <div className="classroom-page__invite-preview-actions">
                    <button
                      type="button"
                      disabled={busy || invitePreview.response.alreadyJoined}
                      onClick={() => void joinClass(pendingJoinCode)}
                    >
                      {invitePreview.response.alreadyJoined ? "Already joined" : "Accept invitation"}
                    </button>
                    <button type="button" className="classroom-page__secondary-button" onClick={dismissInvite}>
                      Not now
                    </button>
                  </div>
                </>
              ) : (
                <div className="classroom-page__invite-preview-loading">
                  <p>{error || "Loading class invitation…"}</p>
                  <button
                    type="button"
                    className="classroom-page__secondary-button"
                    onClick={dismissInvite}
                  >
                    Not now
                  </button>
                </div>
              )}
            </section>
          )}
          <form className="classroom-page__join" onSubmit={(event) => { event.preventDefault(); void joinClass(joinCode); }}>
            <label>
              <span>Join your teacher’s classroom</span>
              <input
                className="pearl-input"
                placeholder="Enter the class code"
                value={joinCode}
                onChange={(event) => setJoinCode(event.currentTarget.value)}
              />
            </label>
            <button type="submit" disabled={busy || !joinCode.trim()}>{busy ? "Joining…" : "Join classroom"}</button>
          </form>
          {loading ? <p className="classroom-page__empty">Loading your classes…</p> : classrooms.length === 0 ? (
            <div className="classroom-page__empty classroom-page__empty--illustrated">
              <span aria-hidden="true">✦</span>
              <h2>Your FSL learning journey starts here</h2>
              <p>Enter the class code from your teacher to see your first practice activity.</p>
            </div>
          ) : classrooms.map((classroom) => (
            <section className="classroom-card classroom-card--student" key={classroom.id}>
              <div className="classroom-card__heading">
                <div><p className="classroom-page__eyebrow">YOUR CLASSROOM</p><h2>{classroom.name}</h2></div>
              </div>
              {classroom.activities.length === 0 ? <p>No practice activities have been assigned yet.</p> : (
                <div className="classroom-card__student-activities">
                  <ActivityList
                    classroomId={classroom.id}
                    activities={classroom.activities}
                    filter={activityFilters[classroom.id] ?? "recent"}
                    onFilterChange={(filter) => setActivityFilters((filters) => ({
                      ...filters,
                      [classroom.id]: filter,
                    }))}
                  >
                    {(activity) => {
                      const completedIds = new Set(
                        activity.attempts
                          .filter((attempt) => attempt.studentId === studentId)
                          .map((attempt) => attempt.gestureId),
                      );
                      const total = activity.gestures.length;
                      const percent = total
                        ? Math.round((completedIds.size / total) * 100)
                        : 0;
                      const isOverdue = Boolean(
                        activity.dueAt &&
                        new Date(activity.dueAt).getTime() < Date.now() &&
                        percent < 100,
                      );
                      const correct = activity.gestures
                        .filter(({ gesture }) => completedIds.has(gesture.id))
                        .map(({ gesture }) => gesture.word);
                      return (
                        <article className="classroom-card__student-activity" key={activity.id}>
                        <div className="classroom-card__student-activity-info">
                          <span className="classroom-card__activity-icon" aria-hidden="true">✦</span>
                          <div>
                            <span className={`classroom-card__activity-status${percent === 100 ? " is-complete" : ""}`}>
                              {percent === 100 ? "Completed" : isOverdue ? "Past due" : "Ready to practice"}
                            </span>
                          <h3>{activity.title}</h3>
                          <p>Gestures: {activity.gestures.map(({ gesture }) => gesture.word).join(", ")}</p>
                          <p>Correct: {correct.length ? correct.join(", ") : "None yet"}</p>
                          {activity.dueAt && <p className={isOverdue ? "classroom-page__deadline classroom-page__deadline--late" : "classroom-page__deadline"}>{isOverdue ? "Past due" : "Due"} {new Date(activity.dueAt).toLocaleString()}</p>}
                          </div>
                        </div>
                        <div className="classroom-card__progress">
                          <strong>{percent}%</strong>
                          <progress value={percent} max={100} aria-label={`${activity.title}: ${percent}% complete`} />
                          <span>{completedIds.size} of {total} correct</span>
                        </div>
                        <Link className="classroom-card__practice-link" to={`/activities/${activity.id}`}>
                          {percent === 100 ? "Practice again" : "Practice now"} <span aria-hidden="true">→</span>
                        </Link>
                        </article>
                      );
                    }}
                  </ActivityList>
                </div>
              )}
            </section>
          ))}
        </>
      )}
    </div>
  );
};

export default ClassroomPage;
