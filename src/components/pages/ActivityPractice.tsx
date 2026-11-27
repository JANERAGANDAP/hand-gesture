import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import GestureDisplay from "../Gesture/GestureDisplay";
import type { Language } from "../../types/language";
import { apiClient } from "../../services/api";
import type { PracticeRecognitionProgress } from "../../services/recognitionApi";
import "./ClassroomPage.css";

interface PracticeActivity {
  id: number;
  title: string;
  dueAt: string | null;
  gestures: { gesture: { id: number; word: string } }[];
}

interface ActivityResult {
  success: true;
  activity: PracticeActivity;
  completedGestureIds: number[];
  progress: number;
}

const ActivityPractice = ({ activeLanguage }: { activeLanguage: Language }) => {
  const { activityId } = useParams();
  const [activity, setActivity] = useState<PracticeActivity | null>(null);
  const [completedIds, setCompletedIds] = useState<number[]>([]);
  const [percent, setPercent] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [verificationMessage, setVerificationMessage] = useState("");

  useEffect(() => {
    let cancelled = false;
    apiClient.get<ActivityResult>(`/classrooms/activities/${activityId}`)
      .then((result) => {
        if (cancelled) return;
        setActivity(result.activity);
        setCompletedIds(result.completedGestureIds);
        setPercent(result.progress);
      })
      .catch((loadError: unknown) => {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : "Could not load this activity.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [activityId]);

  const handlePracticeProgress = useCallback((result: PracticeRecognitionProgress) => {
    if (!result.verified) {
      setVerificationMessage("Keep signing clearly; the system checks several camera readings before counting a gesture.");
      return;
    }
    setCompletedIds((current) =>
      current.includes(result.gestureId) ? current : [...current, result.gestureId],
    );
    setPercent(result.progress);
    setVerificationMessage("Gesture verified and progress saved.");
    setError(null);
  }, []);

  if (loading) return <div className="classroom-page"><p>Loading practice activity…</p></div>;
  if (error && !activity) {
    return <div className="classroom-page"><p className="classroom-page__message classroom-page__message--error">{error}</p><Link to="/classroom">Back to classroom</Link></div>;
  }
  if (!activity) return null;

  return (
    <div className="classroom-page classroom-page--practice">
      <Link to="/classroom" className="classroom-page__back">← Back to classroom</Link>
      <header className="classroom-page__practice-header">
        <div>
          <p className="classroom-page__eyebrow">FSL PRACTICE</p>
          <h1>{activity.title}</h1>
          <p>Practice each assigned sign. Completion is checked by the server across several recognition frames.</p>
          {activity.dueAt && <p className="classroom-page__deadline">Due {new Date(activity.dueAt).toLocaleString()}</p>}
        </div>
      </header>
      {error && <p className="classroom-page__message classroom-page__message--error" role="alert">{error}</p>}
      {verificationMessage && <p className="classroom-page__message" role="status">{verificationMessage}</p>}
      <div className="classroom-page__practice-workspace">
        <section className="classroom-page__practice-camera" aria-label="Camera practice">
          <GestureDisplay
            activeLanguage={activeLanguage}
            practiceActivityId={activity.id}
            onPracticeProgress={handlePracticeProgress}
          />
        </section>
        <aside className="classroom-page__practice-activity" aria-labelledby="practice-targets-title">
          <div className="classroom-page__practice-activity-heading">
            <div>
              <p className="classroom-page__eyebrow">ACTIVITY WORDS</p>
              <h2 id="practice-targets-title">Signs to practice</h2>
            </div>
            <span>{completedIds.length}/{activity.gestures.length}</span>
          </div>
          <progress
            className="classroom-page__activity-progress"
            value={percent}
            max={100}
            aria-label={`${activity.title}: ${percent}% complete`}
          />
          <div className="classroom-page__targets">
            {activity.gestures.map(({ gesture }) => (
              <span className={completedIds.includes(gesture.id) ? "is-complete" : ""} key={gesture.id}>
                {completedIds.includes(gesture.id) ? "✓ " : ""}{gesture.word}
              </span>
            ))}
          </div>
          <p className="classroom-page__practice-activity-help">
            Sign each word while keeping your hand visible in the camera.
          </p>
          <section className="classroom-page__practice-tips" aria-labelledby="practice-tips-title">
            <h3 id="practice-tips-title">Quick practice tips</h3>
            <ul>
              <li>Keep your hands and upper body inside the camera frame.</li>
              <li>Hold each sign steady for a moment so it can be checked.</li>
              <li>Completed signs turn green in your activity list.</li>
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
};

export default ActivityPractice;
