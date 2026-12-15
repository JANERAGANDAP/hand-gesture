// src/components/Gesture/VideoViewport.tsx
import React, { useEffect, useRef, useState } from "react";
import { useToast } from "../../contexts/ToastContext";
import { buildSmartSentence } from "../../utils/sentenceBuilder";
import { composeGesturePhrase } from "../../utils/phraseMatcher";
import CameraSourceSelector from "./CameraSourceSelector";
import { useCameraDevices } from "../../hooks/useCameraDevices";
import { getGesturePhrases } from "../../services/catalogApi";
import type { GesturePhrase } from "../../services/catalogApi";
import { closeCameraStream, openCameraStream } from "../../utils/cameraStream";
import { RECOGNITION_UI_CONFIG } from "../../config/recognitionConfig";
import { GestureStabilityTracker } from "../../utils/gestureStability";
import { extractFeatures } from "../../utils/featureExtractor";
import {
  recognize,
  type PracticeRecognitionProgress,
} from "../../services/recognitionApi";
import { loadHolisticScript } from "../../utils/holisticLoader";
import { drawSkeleton } from "../../utils/drawSkeleton";
import FingerStatus from "./FingerStatus";
const RECOGNITION_REQUEST_INTERVAL_MS =
  RECOGNITION_UI_CONFIG.MIN_RECOGNIZE_INTERVAL_MS;
function normalizeConfidence(raw: number): number {
  const value = raw > 1 ? raw / 100 : raw;
  return Math.max(0, Math.min(1, value));
}
function passesConfidenceGate(confidence: number): boolean {
  return (
    normalizeConfidence(confidence) >=
    RECOGNITION_UI_CONFIG.CONFIDENCE_THRESHOLD
  );
}
type Language = "English" | "Cebuano" | "Tagalog" | "Ilocano" | "Bikolano";
interface VideoViewportProps {
  language: Language;
  isCapturing: boolean;
  onGestureDetected?: (gestureName: string, language: string) => void;
  onWordDetected?: (gestureName: string, language: string) => void;
  practiceActivityId?: number;
  onPracticeProgress?: (progress: PracticeRecognitionProgress) => void;
}
const VideoViewport: React.FC<VideoViewportProps> = ({
  language,
  isCapturing,
  onGestureDetected,
  onWordDetected,
  practiceActivityId,
  onPracticeProgress,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const {
    devices,
    selectedDeviceId,
    setSelectedDeviceId,
    deviceError,
    refreshDevices,
  } = useCameraDevices();
  const lastWordRef = useRef("");
  const lastWordTimeRef = useRef(0);
  const sentenceBufferRef = useRef<string[]>([]);
  const stabilityTrackerRef = useRef(
    new GestureStabilityTracker(
      RECOGNITION_UI_CONFIG.CONFIDENCE_THRESHOLD,
      RECOGNITION_UI_CONFIG.DETECTION_STABILITY_MS,
      RECOGNITION_UI_CONFIG.CONSECUTIVE_MATCH_THRESHOLD,
    ),
  );
  // Phase 6 UNKNOWN path: separate streak from streakWordRef/streakCountRef
  // above (which track a specific candidate word repeating) — this tracks
  // consecutive "we have no idea" responses instead, regardless of which
  // word (if any) briefly flickered as a low-scoring candidate in between.
  const unknownStreakRef = useRef(0);
  const [isUnknown, setIsUnknown] = useState(false);
  // Hand-tracking model status, shown as an overlay so the first-load wait
  // is visible instead of looking like a frozen camera.
  const [modelStatus, setModelStatus] = useState<
    "loading" | "ready" | "error"
  >("loading");
  // Bumped by the Retry button to re-run model loading and camera start.
  const [modelRetryKey, setModelRetryKey] = useState(0);
  const [recognitionHint, setRecognitionHint] = useState("");
  // Latest language, read inside the camera effect so changing language
  // does not restart the camera or reload the hand-tracking model.
  const languageRef = useRef(language);
  useEffect(() => {
    languageRef.current = language;
  }, [language]);
  useEffect(() => {
    setModelStatus("loading");
  }, [modelRetryKey]);
  const [sentence, setSentence] = useState<string[]>([]);
  const phraseDefinitionsRef = useRef<GesturePhrase[]>([]);
  const [confidence, setConfidence] = useState<number>(0);
  const [handVisible, setHandVisible] = useState(false);
  const handVisibleRef = useRef(false);
  const [fingerStates, setFingerStates] = useState({
    left: [false, false, false, false, false],
    right: [false, false, false, false, false],
    leftDetected: false,
    rightDetected: false,
  });
  const fingerStateSignatureRef = useRef("");
  const [previewWord, setPreviewWord] = useState<string | null>(null);
  const { showToast } = useToast();
  const onGestureDetectedRef = useRef(onGestureDetected);
  const onWordDetectedRef = useRef(onWordDetected);
  const onPracticeProgressRef = useRef(onPracticeProgress);
  const showToastRef = useRef(showToast);
  useEffect(() => {
    onGestureDetectedRef.current = onGestureDetected;
  }, [onGestureDetected]);
  useEffect(() => {
    onWordDetectedRef.current = onWordDetected;
  }, [onWordDetected]);
  useEffect(() => {
    onPracticeProgressRef.current = onPracticeProgress;
  }, [onPracticeProgress]);
  useEffect(() => {
    showToastRef.current = showToast;
  }, [showToast]);
  useEffect(() => {
    let active = true;
    void getGesturePhrases()
      .then((phrases) => {
        if (active) phraseDefinitionsRef.current = phrases;
      })
      .catch((error: unknown) => {
        console.error("Could not load combined gesture phrases:", error);
        if (active) {
          showToastRef.current(
            "Could not load combined phrases. You can still compose sentences from individual gestures.",
            "error",
          );
        }
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!isCapturing) {
      handVisibleRef.current = false;
      setHandVisible(false);
      if (canvasRef.current) {
        const context = canvasRef.current.getContext("2d");
        context?.clearRect(
          0,
          0,
          canvasRef.current.width,
          canvasRef.current.height,
        );
      }
      setSentence([]);
      sentenceBufferRef.current = [];
      setConfidence(0);
      setRecognitionHint("");
      setPreviewWord(null);
      stabilityTrackerRef.current.reset();
      unknownStreakRef.current = 0;
      setIsUnknown(false);
      lastWordRef.current = "";
      lastWordTimeRef.current = 0;
    }
  }, [isCapturing]);
  useEffect(() => {
    if (!isCapturing || !videoRef.current) return;
    let holistic: any = null;
    let cameraStream: MediaStream | null = null;
    let frameHandle: number | null = null;
    let stopped = false;
    let requestInFlight = false;
    let lastRequestAt = 0;
    let hasReceivedResults = false;
    let startupTimer: ReturnType<typeof setTimeout> | null = null;
    const recordedFrames: Array<{ timestamp: number; features: any }> = [];
    const start = async () => {
      try {
        await loadHolisticScript();
        if (stopped) return;
        const Holistic = window.Holistic;
        if (!Holistic) throw new Error("MediaPipe Holistic is unavailable");
        holistic = new Holistic({
          locateFile: (file: string) =>
            `https://cdn.jsdelivr.net/npm/@mediapipe/holistic@0.5.1675471629/${file.replace(/^\/+/, "")}`,
        });
        holistic.setOptions({
          modelComplexity: 0,
          smoothLandmarks: true,
          minDetectionConfidence: 0.35,
          minTrackingConfidence: 0.35,
        });
      } catch (error) {
        console.error("MediaPipe Holistic failed to load:", error);
        if (!stopped) {
          setModelStatus("error");
          showToastRef.current("MediaPipe face, pose, and hand tracking failed to load.", "error");
        }
        return;
      }
      if (stopped) return;
      const handleRecognitionResult = (result: any) => {
        if (result?.practiceProgress) {
          onPracticeProgressRef.current?.(result.practiceProgress);
        }
        const rawConfidence = Number(result?.confidence ?? 0);
        setConfidence(Math.round(normalizeConfidence(rawConfidence) * 100));
        if (result?.warning === "rate_limited") {
          setRecognitionHint("Recognition is busy. Keep holding the sign and try again shortly.");
          return;
        }
        if (result?.recognized && result.word) {
          unknownStreakRef.current = 0;
          setIsUnknown(false);
          setRecognitionHint("");
          const confidenceValue = Number(result.confidence ?? 0);
          if (!passesConfidenceGate(confidenceValue)) {
            stabilityTrackerRef.current.reset();
            setPreviewWord(null);
            return;
          }
          const word = result.word;
          const now2 = Date.now();
          if (
            !stabilityTrackerRef.current.accepts(
              word,
              normalizeConfidence(confidenceValue),
              now2,
            )
          ) {
            if (stabilityTrackerRef.current.hasAccepted(word)) return;
            setPreviewWord(word);
            return;
          }
          const isSameWord = lastWordRef.current === word;
          const timeSinceLast = now2 - lastWordTimeRef.current;
          if (
            isSameWord &&
            timeSinceLast < RECOGNITION_UI_CONFIG.REPEAT_DEBOUNCE_MS
          ) {
            return;
          }
          if (
            !isSameWord &&
            timeSinceLast < RECOGNITION_UI_CONFIG.WORD_TRANSITION_DEBOUNCE_MS
          ) {
            return;
          }
          lastWordRef.current = word;
          lastWordTimeRef.current = now2;
          setPreviewWord(null);
          const updated = [...sentenceBufferRef.current, word];
          sentenceBufferRef.current = updated;
          setSentence(updated);
          onWordDetectedRef.current?.(word, languageRef.current);
          showToastRef.current(`Recognized: ${word}`, "success");
        } else if (result?.warning !== "rate_limited") {
          if (result?.reason === "no_training_data") {
            setRecognitionHint(
              "No saved gestures are available yet. Record and save gestures first.",
            );
          } else if (result?.reason === "still_training") {
            const remaining = Number(result.samplesNeeded ?? 0);
            setRecognitionHint(
              result.trainingWord
                ? `“${result.trainingWord}” needs ${remaining} more recording${remaining === 1 ? "" : "s"} before it can be recognized.`
                : "Saved gesture recordings are still being prepared for recognition.",
            );
          } else if (
            result?.reason === "low_confidence" ||
            result?.reason === "low_match"
          ) {
            setRecognitionHint(
              "Sign tracked, but it doesn't match a saved sign confidently yet. Try a clear view or record more examples.",
            );
          } else if (result?.reason === "request_failed") {
            setRecognitionHint(
              "Could not reach the recognition service. Check your connection and sign in again if needed.",
            );
          } else {
            setRecognitionHint("");
          }
          if (
            result?.reason === "low_confidence" ||
            result?.reason === "low_match"
          ) {
            unknownStreakRef.current += 1;
            if (
              unknownStreakRef.current >=
              RECOGNITION_UI_CONFIG.UNKNOWN_STREAK_THRESHOLD
            ) {
              setIsUnknown(true);
            }
          } else {
            unknownStreakRef.current = 0;
            setIsUnknown(false);
          }
          stabilityTrackerRef.current.reset();
          setPreviewWord(null);
        }
      };
      holistic.onResults(async (results: any) => {
        if (stopped) return;
        try {
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (!video || !canvas) return;
          const width = video.videoWidth || 640;
          const height = video.videoHeight || 480;
          if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
          }
          const context = canvas.getContext("2d");
          context?.clearRect(0, 0, canvas.width, canvas.height);
          if (context) drawSkeleton(context, results);

          if (!hasReceivedResults) {
            hasReceivedResults = true;
            if (startupTimer) {
              clearTimeout(startupTimer);
              startupTimer = null;
            }
            setModelStatus("ready");
          }
          const handLandmarks = [
            results.leftHandLandmarks,
            results.rightHandLandmarks,
          ];
          const foundHands = handLandmarks.some(
            (landmarks) => Array.isArray(landmarks) && landmarks.length > 0,
          );
          if (handVisibleRef.current !== foundHands) {
            handVisibleRef.current = foundHands;
            setHandVisible(foundHands);
          }
          const features = extractFeatures(
            results.poseLandmarks,
            results.leftHandLandmarks,
            results.rightHandLandmarks,
            results.faceLandmarks ?? [],
          );
          if (features) {
            const leftDetected = Boolean(results.leftHandLandmarks?.length);
            const rightDetected = Boolean(results.rightHandLandmarks?.length);
            const signature = [
              ...features.left_fingers,
              ...features.right_fingers,
              leftDetected,
              rightDetected,
            ].join("");
            if (signature !== fingerStateSignatureRef.current) {
              fingerStateSignatureRef.current = signature;
              setFingerStates({
                left: features.left_fingers,
                right: features.right_fingers,
                leftDetected,
                rightDetected,
              });
            }
          }
          if (!features) {
            setConfidence(0);
            stabilityTrackerRef.current.reset();
            setPreviewWord(null);
            setRecognitionHint(
              foundHands
                ? "Keep your face, shoulders, and upper body in view so the sign can be recognized."
                : "",
            );
            return;
          }
          setRecognitionHint("");

          recordedFrames.push({ timestamp: Date.now(), features });
          if (recordedFrames.length > 30) recordedFrames.shift();
          if (!foundHands) {
            setConfidence(0);
            stabilityTrackerRef.current.reset();
            setPreviewWord(null);
            return;
          }
          const now = Date.now();
          if (
            requestInFlight ||
            now - lastRequestAt < RECOGNITION_REQUEST_INTERVAL_MS
          ) {
            return;
          }
          requestInFlight = true;
          lastRequestAt = now;
          void recognize({
            features,
            sequence: recordedFrames.slice(-28),
            activityId: practiceActivityId,
          })
            .then((result) => {
              if (!stopped) handleRecognitionResult(result);
            })
            .catch((error) => {
              console.error("Could not recognize saved gestures:", error);
              if (!stopped) {
                setRecognitionHint("Could not reach gesture recognition. Check your connection and try again.");
              }
            })
            .finally(() => {
              requestInFlight = false;
            });
        } catch (error) {
          console.error("Live gesture recognition failed:", error);
          setRecognitionHint("Recognition encountered an error. Please try again.");
        }
      });
      startupTimer = setTimeout(() => {
        if (stopped || hasReceivedResults) return;
        setModelStatus("error");
        showToastRef.current(
          "Face, pose, and hand tracking did not start. Check the network and retry.",
          "error",
        );
      }, 20000);
      try {
        await holistic.initialize();
        if (stopped) return;
        const video = videoRef.current;
        if (!video) throw new Error("Camera preview is unavailable");
        cameraStream = await openCameraStream(video, selectedDeviceId);
        if (stopped) {
          closeCameraStream(video, cameraStream);
          return;
        }
        void refreshDevices();
        const sendNextFrame = async () => {
          if (stopped) return;
          if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
            try {
              await holistic.send({ image: video });
            } catch (error) {
              console.error("MediaPipe Holistic frame processing failed:", error);
              if (!hasReceivedResults && !stopped) {
                setModelStatus("error");
                showToastRef.current(
                  "Face, pose, and hand tracking failed to process camera frames.",
                  "error",
                );
              }
            }
          }
          if (!stopped) {
            frameHandle = window.requestAnimationFrame(() => {
              void sendNextFrame();
            });
          }
        };
        void sendNextFrame();
      } catch (error) {
        console.error("Could not start the live recognition camera:", error);
        if (startupTimer) {
          clearTimeout(startupTimer);
          startupTimer = null;
        }
        if (!stopped) {
          setModelStatus("error");
          const message =
            error instanceof Error ? error.message : "Camera access failed";
          setRecognitionHint(
            `${message} Check camera permission or choose another camera source.`,
          );
          showToastRef.current(
            "Could not start the selected camera. Check its connection and browser permission.",
            "error",
          );
        }
      }
    };
    void start();
    return () => {
      stopped = true;
      if (startupTimer) clearTimeout(startupTimer);
      if (frameHandle !== null) window.cancelAnimationFrame(frameHandle);
      if (canvasRef.current) {
        const context = canvasRef.current.getContext("2d");
        context?.clearRect(
          0,
          0,
          canvasRef.current.width,
          canvasRef.current.height,
        );
      }
      handVisibleRef.current = false;
      recordedFrames.length = 0;
      const video = videoRef.current;
      if (video) closeCameraStream(video, cameraStream);
      holistic?.close();
    };
  }, [
    isCapturing,
    modelRetryKey,
    practiceActivityId,
    refreshDevices,
    selectedDeviceId,
  ]);
  const speakSentence = () => {
    if (sentenceBufferRef.current.length === 0) return;
    onGestureDetectedRef.current?.(
      composeGesturePhrase(
        sentenceBufferRef.current,
        phraseDefinitionsRef.current,
        buildSmartSentence,
      ),
      languageRef.current,
    );
    sentenceBufferRef.current = [];
    setSentence([]);
    lastWordRef.current = "";
    stabilityTrackerRef.current.reset();
  };
  const undoLastWord = () => {
    const updated = sentenceBufferRef.current.slice(0, -1);
    sentenceBufferRef.current = updated;
    setSentence(updated);
  };
  const clearSentence = () => {
    sentenceBufferRef.current = [];
    setSentence([]);
    lastWordRef.current = "";
    stabilityTrackerRef.current.reset();
  };
  return (
    <div style={styles.container}>
      <div style={styles.header}>
        <h2 style={styles.title}>Live Gesture Recognition</h2>
        <span style={{ fontSize: 12, color: "var(--pearl-text-muted, #6b7280)" }}>
          Matches saved gesture recordings
        </span>
      </div>

      <div style={{ marginBottom: 12 }}>
        <CameraSourceSelector
          devices={devices}
          selectedDeviceId={selectedDeviceId}
          onChange={(deviceId) => {
            setModelStatus("loading");
            setSelectedDeviceId(deviceId);
          }}
          onRefresh={() => void refreshDevices()}
          error={deviceError}
        />
      </div>

      <div style={styles.cameraCard}>
        <video ref={videoRef} autoPlay playsInline muted style={styles.video} />
        <canvas ref={canvasRef} style={styles.canvas} />

        {modelStatus === "loading" && (
          <div style={styles.modelStatusOverlay}>
            Loading face, upper-body, and hand tracking…
          </div>
        )}
        {modelStatus === "error" && (
          <div style={styles.modelStatusOverlay}>
            Tracking failed to load.
            <button
              type="button"
              style={styles.retryButton}
              onClick={() => setModelRetryKey((key) => key + 1)}
            >
              Retry
            </button>
          </div>
        )}

        <div
          aria-label={`Gesture match confidence: ${confidence}%`}
          title="Match confidence, not hand-detection status"
          style={styles.confidenceBadge(confidence)}
        >
          Match {confidence}%
        </div>
        {modelStatus === "ready" && (
          <div style={styles.handStatus}>
            {handVisible ? "Hand landmarks detected" : "Show your hand in view"}
          </div>
        )}
        {modelStatus === "ready" && (
          <div
            style={{
              position: "absolute",
              left: 16,
              bottom: 16,
              maxWidth: "calc(100% - 32px)",
              zIndex: 10,
              pointerEvents: "none",
            }}
          >
            <FingerStatus {...fingerStates} />
          </div>
        )}

      </div>

      <div style={styles.transcription}>
        {sentence.length > 0 || previewWord ? (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: "#6b7280" }}>
              Recognized signs {sentence.length > 0 ? `(${sentence.length})` : ""}
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, flexWrap: "wrap" }}>
              {sentence.map((word, index) => (
                <span key={`${index}-${word}`} style={{
                  padding: "6px 12px",
                  borderRadius: 999,
                  background: "rgba(111,192,158,0.2)",
                  border: "1px solid #6fc09e",
                  fontSize: 14,
                  fontWeight: 800,
                  color: "#1f7a5c",
                }}>
                  {word}
                </span>
              ))}
              {previewWord && (
                <span style={styles.previewWord}>{previewWord}…</span>
              )}
              {sentence.length === 0 && !previewWord && (
                <span style={{ color: "#9ca3af" }}>Your signs will appear here</span>
              )}
            </div>
            <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <button type="button" onClick={speakSentence} disabled={sentence.length === 0} style={styles.sentenceButton}>
                Compose &amp; speak
              </button>
              <button type="button" onClick={undoLastWord} disabled={sentence.length === 0} style={styles.sentenceButton}>
                Backspace / Undo
              </button>
              <button type="button" onClick={clearSentence} disabled={sentence.length === 0} style={styles.sentenceButton}>
                Clear
              </button>
            </div>
          </div>
        ) : isUnknown ? (
          // Phase 6 UNKNOWN path: distinct from the idle "—" below — this
          // means the model looked at several frames of real signing and
          // confidently has no match, not just "nothing happening yet".
          <span
            style={{
              color: "var(--pastel-coral-deep, #c2665f)",
              opacity: 0.85,
              fontStyle: "italic",
            }}
          >
            ❓ Sign not recognized
          </span>
        ) : recognitionHint ? (
          <span style={styles.recognitionHint}>{recognitionHint}</span>
        ) : (
          <span
            style={{
              color: "var(--pearl-text-muted, #6b7280)",
              opacity: 0.6,
            }}
          >
            —
          </span>
        )}
      </div>
    </div>
  );
};
const styles = {
  container: {
    width: "100%",
    maxWidth: "680px",
    margin: "0 auto",
  } as React.CSSProperties,
  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 10,
    marginBottom: 16,
  } as React.CSSProperties,
  title: {
    margin: 0,
    color: "var(--pearl-text, #1f2937)",
    fontSize: 22,
    fontWeight: 600,
  },
  cameraCard: {
    position: "relative",
    width: "100%",
    aspectRatio: "4 / 3",
    maxHeight: "500px",
    // Kept dark deliberately — a camera viewfinder reads better as a dark
    // "lens" frame even inside a light-themed page (same reason camera
    // apps stay dark regardless of system theme).
    background: "#111827",
    borderRadius: 20,
    overflow: "hidden",
    border: "1px solid var(--pearl-border, rgba(15,23,42,0.09))",
    boxShadow: "0 10px 30px rgba(15,23,42,0.12)",
  } as React.CSSProperties,
  video: {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    objectFit: "cover",
    transform: "scaleX(-1)",
    background: "#000",
  } as React.CSSProperties,
  canvas: {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    objectFit: "cover",
    pointerEvents: "none",
    zIndex: 2,
    transform: "scaleX(-1)",
  } as React.CSSProperties,
  handStatus: {
    position: "absolute",
    left: 16,
    top: 16,
    padding: "6px 11px",
    borderRadius: 999,
    color: "#f8fafc",
    background: "rgba(15, 23, 42, 0.72)",
    border: "1px solid rgba(255,255,255,0.28)",
    fontSize: 12,
    fontWeight: 700,
    zIndex: 10,
    pointerEvents: "none",
  } as React.CSSProperties,
  confidenceBadge: (value: number) =>
    ({
      position: "absolute",
      top: 16,
      right: 16,
      padding: "6px 12px",
      borderRadius: 999,
      fontSize: 13,
      fontWeight: 700,
      color: "var(--pastel-text-on-pastel, #1f2937)",
      background:
        value >= RECOGNITION_UI_CONFIG.CONFIDENCE_THRESHOLD * 100
          ? "var(--pastel-mint, #9bd8bd)"
          : "var(--pastel-coral, #f3b3ae)",
      zIndex: 10,
      transition: "background 0.2s ease",
    }) as React.CSSProperties,
  modelStatusOverlay: {
    position: "absolute",
    top: "50%",
    left: "50%",
    transform: "translate(-50%, -50%)",
    padding: "10px 18px",
    borderRadius: 14,
    fontSize: 13.5,
    fontWeight: 600,
    color: "#f9fafb",
    background: "rgba(17,24,39,0.82)",
    zIndex: 10,
    textAlign: "center",
    display: "flex",
    alignItems: "center",
    gap: 10,
  } as React.CSSProperties,
  retryButton: {
    padding: "4px 12px",
    borderRadius: 999,
    border: "none",
    fontSize: 12.5,
    fontWeight: 700,
    cursor: "pointer",
    color: "#1f2937",
    background: "var(--pastel-mint, #9bd8bd)",
  } as React.CSSProperties,
  captureWarningBanner: {
    position: "absolute",
    top: 58,
    left: 12,
    right: 12,
    margin: "0 auto",
    width: "fit-content",
    maxWidth: "calc(100% - 24px)",
    padding: "7px 14px",
    borderRadius: 14,
    fontSize: 12.5,
    fontWeight: 600,
    color: "#1a1200",
    background: "rgba(255,204,0,0.92)",
    zIndex: 10,
    whiteSpace: "normal",
    textAlign: "center",
    lineHeight: 1.3,
    boxSizing: "border-box",
  } as React.CSSProperties,
  transcription: {
    marginTop: 16,
    width: "100%",
    boxSizing: "border-box",
    background: "var(--pearl-surface, #fff)",
    border: "1px solid var(--pearl-border, rgba(15,23,42,0.09))",
    boxShadow: "0 6px 18px rgba(15,23,42,0.06)",
    padding: "16px 24px",
    borderRadius: 16,
    fontSize: "clamp(18px, 5vw, 28px)",
    fontWeight: 700,
    color: "var(--pearl-text, #1f2937)",
    textAlign: "center",
    minHeight: 24,
  } as React.CSSProperties,
  previewWord: {
    color: "var(--pastel-mint-deep, #6fc09e)",
    fontStyle: "italic",
  } as React.CSSProperties,
  recognitionHint: {
    display: "block",
    color: "var(--pearl-text-muted, #6b7280)",
    fontSize: 14,
    fontWeight: 500,
    lineHeight: 1.45,
  } as React.CSSProperties,
  sentenceButton: {
    border: "1px solid rgba(31,122,92,0.22)",
    borderRadius: 14,
    padding: "10px 15px",
    color: "#174b3a",
    background: "linear-gradient(180deg, #f3fbf7, #e8f5ee)",
    fontSize: 13,
    fontWeight: 700,
    cursor: "pointer",
    minHeight: 42,
    boxShadow: "0 3px 10px rgba(31,122,92,0.08)",
  } as React.CSSProperties,
};
export default VideoViewport;