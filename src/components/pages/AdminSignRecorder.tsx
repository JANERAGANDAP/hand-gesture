import React, { useEffect, useRef, useState, useCallback } from "react";
import { detectPoseGesture } from "../../hooks/useGestureAI";
import { extractFeatures } from "../../utils/featureExtractor";
import { drawSkeleton } from "../../utils/drawSkeleton";
import {
  saveGesture,
  checkGestureConsistency,
  uploadHandCrop,
  attachHandCropUrl,
} from "../../services/gestureApi";
import { uploadRecordedSignVideo } from "../../services/api";
import { recognize } from "../../services/recognitionApi";
import { RECOGNITION_UI_CONFIG } from "../../config/recognitionConfig";
import {
  type WristSnapshot,
  wristSnapshot,
  isTrackingGlitch,
  getCaptureWarning,
} from "../../utils/captureQuality";
import { captureHandCropBlob, computeHandBoundingBox } from "../../utils/handCrop";
import {
  loadImageFile,
  extractFeaturesFromImage,
  cropImageToBlob,
  pickDominantHandLandmarks,
} from "../../utils/imageSampleExtractor";
import {
  resolveHandBox,
  preloadYoloHandDetector,
} from "../../utils/yoloHandDetector";
import { loadHolisticScript } from "../../utils/holisticLoader";
import CameraSourceSelector from "../Gesture/CameraSourceSelector";
import FingerStatus from "../Gesture/FingerStatus";
import { useCameraDevices } from "../../hooks/useCameraDevices";
import { closeCameraStream, openCameraStream } from "../../utils/cameraStream";
declare const Holistic: any;
const RECORD_FRAMES = 30;
const MIN_SIGN_VIDEO_DURATION_MS = 2000;
const MAX_SIGN_VIDEO_DURATION_MS = 5000;
const LIVE_VIDEO_STOP_BUFFER_MS = 100;
const RECOGNITION_INTERVAL = 1500;
export const RECOMMENDED_RECORDINGS = 10;
const CONSECUTIVE_MATCH_THRESHOLD =
  RECOGNITION_UI_CONFIG.CONSECUTIVE_MATCH_THRESHOLD;
const SWITCH_CONFIDENCE_MARGIN = 10;
const MAX_JITTER_EVENTS_PER_TAKE = 6;
interface RecordedFrame {
  timestamp: number;
  features: any;
}
function averageFeatureFrames(frames: any[]): any {
  if (!frames.length) return {};
  const result: any = {
    ...frames[0],
  };
  const keys = Object.keys(frames[0]);
  for (const key of keys) {
    const vals = frames.map((f) => f[key]);
    if (typeof vals[0] === "number") {
      result[key] =
        vals.reduce((a: number, b: number) => a + b, 0) / vals.length;
    } else if (typeof vals[0] === "boolean") {
      const trueCount = vals.filter(Boolean).length;
      result[key] = trueCount > vals.length / 2;
    } else if (Array.isArray(vals[0])) {
      result[key] = vals[0].map((_: any, i: number) => {
        const elements = vals.map((v) => v[i]);
        if (typeof elements[0] === "boolean") {
          return elements.filter(Boolean).length > vals.length / 2;
        }
        return (
          elements.reduce((a: number, b: number) => a + b, 0) / vals.length
        );
      });
    }
  }
  return result;
}
// Runs after the gesture record is already saved — see saveRecordedGesture.
// Upload can be slow/stalled (that's the whole reason this was pulled out
// of the save path), so it's fired without blocking the UI. On failure the
// gesture stays saved (word/sequence/DTW data intact), but we surface an
// error rather than silently dropping the CNN training image like before.
async function uploadAndAttachHandCrop(
  gestureId: number,
  blob: Blob,
): Promise<void> {
  const uploadStart = performance.now();
  const uploadResult = await uploadHandCrop(blob);
  console.log(
    `[gesture-save-timing] hand-crop upload (background): ${Math.round(performance.now() - uploadStart)}ms`,
  );
  if (!uploadResult.success || !uploadResult.url) {
    alert(
      `Gesture saved, but the hand-shape image failed to upload: ${uploadResult.error ?? "unknown error"}. ` +
        `This recording won't be used for CNN training until it's re-captured.`,
    );
    return;
  }
  const attachStart = performance.now();
  const attachResult = await attachHandCropUrl(gestureId, uploadResult.url);
  console.log(
    `[gesture-save-timing] attach hand-crop (background): ${Math.round(performance.now() - attachStart)}ms`,
  );
  if (!attachResult.success) {
    alert(
      `Hand-shape image uploaded, but couldn't be attached to the gesture: ${attachResult.error ?? "unknown error"}.`,
    );
  }
}
// Uploaded-video path: lets an admin/teacher pick an existing clip of the
// sign instead of recording live. Seeks a hidden <video> element frame by
// frame across the clip (skipping the first/last 8%, which are usually
// hand-raising/lowering rather than the sign itself), runs each sampled
// frame through its own Holistic instance (modelComplexity 1 — this path
// isn't real-time, so accuracy matters more than speed here), and samples
// down to RECORD_FRAMES evenly-spaced frames — the same frame count and
// shape saveRecordedGesture/finishRecording already expect from a live
// take, so nothing downstream needs to know the frames came from a file.
const UPLOAD_TRIM_START = 0.08;
const UPLOAD_TRIM_END = 0.92;
// A clip that mostly doesn't show a hand (wrong file, hands out of frame
// for most of it) isn't worth training on — reject rather than silently
// save a mostly-empty gesture.
const MIN_HAND_FRAME_FRACTION = 0.6;
// How many sampled frames on either side of the temporal midpoint to try
// for a hand-shape crop before giving up on this take's crop entirely —
// see the retry loop in processUploadedVideo(). Wide enough to survive one
// or two bad frames, narrow enough to stay near the fully-formed sign
// rather than drifting into transition frames at the clip's edges.
const HAND_CROP_RETRY_WINDOW = 4;

function seekVideoTo(video: HTMLVideoElement, time: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onSeeked = () => {
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
      resolve();
    };
    const onError = () => {
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
      reject(new Error("Video seek failed"));
    };
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("error", onError);
    video.currentTime = time;
  });
}

function loadVideoFile(file: File): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = URL.createObjectURL(file);
    video.onloadedmetadata = () => resolve(video);
    video.onerror = () => reject(new Error("Couldn't read this video file"));
  });
}

const AdminSignRecorder: React.FC = () => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const {
    devices,
    selectedDeviceId,
    setSelectedDeviceId,
    deviceError,
    refreshDevices,
  } = useCameraDevices();
  const videoRecorderRef = useRef<MediaRecorder | null>(null);
  const videoRecordingPromiseRef = useRef<Promise<Blob> | null>(null);
  const videoChunksRef = useRef<Blob[]>([]);
  const videoCaptureStartedAtRef = useRef(0);
  const videoCaptureTimerRef = useRef<number | null>(null);
  const recordingCountdownTimerRef = useRef<number | null>(null);
  const videoBlobRef = useRef<Blob | null>(null);
  const finishingRecordingRef = useRef(false);
  const finishRecordingRef = useRef<
    ((frames: RecordedFrame[]) => Promise<void>) | null
  >(null);
  const framesRef = useRef<RecordedFrame[]>([]);
  const [showNameDialog, setShowNameDialog] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // Paired with isSaving above but checked/set synchronously — the state
  // flag drives the disabled button, but disabling only takes effect after
  // React re-renders. A fast double-click can fire the handler twice before
  // that paint happens, which would send two save requests for the same
  // recording. This ref closes that gap independent of render timing.
  const isSavingRef = useRef(false);
  const [gestureName, setGestureName] = useState("");
  const [translationsInput, setTranslationsInput] = useState("{}");
  const [aliasesInput, setAliasesInput] = useState("");
  // Phase 2 of the CNN plan: gestureType is a per-word decision. Defaults to
  // "dynamic" for a brand-new word; locked to the word's existing value
  // (via existingGestureTypeRef, set from the consistency-check response)
  // once that word already has recordings, so a word can't end up with a
  // mix of static and dynamic takes.
  const [gestureType, setGestureType] = useState<"static" | "dynamic">(
    "dynamic",
  );
  const existingGestureTypeRef = useRef<"static" | "dynamic" | null>(null);
  const [recordedFeatures, setRecordedFeatures] = useState<any[]>([]);
  const [fingerStates, setFingerStates] = useState({
    left: [false, false, false, false, false],
    right: [false, false, false, false, false],
    leftDetected: false,
    rightDetected: false,
  });
  const fingerStateSignatureRef = useRef("");
  const [batchCount, setBatchCount] = useState(RECOMMENDED_RECORDINGS);
  const [batchInterval, setBatchInterval] = useState(4);
  const [batchProgress, setBatchProgress] = useState<{
    saved: number;
    total: number;
    waiting: boolean;
    interval: number;
  } | null>(null);
  const [batchTakeReady, setBatchTakeReady] = useState(false);
  const batchRef = useRef({ active: false, saved: 0, total: 0, interval: 4 });
  const batchWaitTimerRef = useRef<number | null>(null);
  const batchAutoSaveInFlightRef = useRef(false);
  const saveRecordedGestureRef = useRef<(() => Promise<void>) | null>(null);
  const [hasRecordedVideo, setHasRecordedVideo] = useState(false);
  const [recordingPreview, setRecordingPreview] = useState<{
    url: string;
    type: "video" | "image";
  } | null>(null);
  const recordingPreviewUrlRef = useRef<string | null>(null);
  const [recordingsForCurrentWord, setRecordingsForCurrentWord] = useState(0);
  // Captured once per take, at the temporal midpoint of the recording — see
  // Phase 1 CNN plan. Null until capture succeeds; upload happens lazily in
  // saveRecordedGesture so a failed/skipped capture never blocks saving the
  // gesture itself (DTW training data is still the priority).
  const handCropBlobRef = useRef<Blob | null>(null);
  const handCropCapturedForTakeRef = useRef(false);
  // Guards against overlapping resolveHandBox() calls when consecutive
  // frames both see handCropCapturedForTakeRef still false — only one
  // capture attempt should ever be in flight at a time.
  const handCropAttemptInFlightRef = useRef(false);
  const recognitionFramesRef = useRef<RecordedFrame[]>([]);
  const holisticClosedRef = useRef(false);
  const recognitionLockRef = useRef(false);
  const streakWordRef = useRef<string | null>(null);
  const streakCountRef = useRef(0);
  const lockedWordRef = useRef<string | null>(null);
  const lockedConfidenceRef = useRef(0);
  const recognitionCooldownRef = useRef(0);
  const isRecordingRef = useRef(false);
  const jitterEventsRef = useRef(0);
  const wristHistoryRef = useRef<WristSnapshot[]>([]);
  const [captureWarning, setCaptureWarning] = useState<string | null>(null);
  const [isCameraOn, setIsCameraOn] = useState(false);
  const [isCameraReady, setIsCameraReady] = useState(false);
  const cameraReadyRef = useRef(false);
  const [handDetected, setHandDetected] = useState(false);
  const handDetectedRef = useRef(false);
  const [isRecording, setIsRecording] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isProcessingUpload, setIsProcessingUpload] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [currentLabel, setCurrentLabel] = useState("Waiting...");
  const currentLabelRef = useRef("Waiting...");
  const [recordProgress, setRecordProgress] = useState(0);
  const updateLabel = useCallback((label: string) => {
    currentLabelRef.current = label;
    setCurrentLabel(label);
  }, []);
  const stopAutoBatch = useCallback(
    (message?: string) => {
      batchRef.current.active = false;
      if (batchWaitTimerRef.current !== null) {
        window.clearTimeout(batchWaitTimerRef.current);
        batchWaitTimerRef.current = null;
      }
      if (recordingCountdownTimerRef.current !== null) {
        window.clearInterval(recordingCountdownTimerRef.current);
        recordingCountdownTimerRef.current = null;
        setCountdown(null);
      }
      setBatchTakeReady(false);
      setBatchProgress(null);
      if (message) updateLabel(message);
    },
    [updateLabel],
  );
  useEffect(
    () => () => {
      if (recordingCountdownTimerRef.current !== null) {
        window.clearInterval(recordingCountdownTimerRef.current);
      }
      if (batchWaitTimerRef.current !== null) {
        window.clearTimeout(batchWaitTimerRef.current);
      }
    },
    [],
  );
  const clearRecordingPreview = useCallback(() => {
    if (recordingPreviewUrlRef.current) {
      URL.revokeObjectURL(recordingPreviewUrlRef.current);
      recordingPreviewUrlRef.current = null;
    }
    setRecordingPreview(null);
  }, []);
  const setRecordingPreviewFromBlob = useCallback(
    (blob: Blob, type: "video" | "image") => {
      clearRecordingPreview();
      const url = URL.createObjectURL(blob);
      recordingPreviewUrlRef.current = url;
      setRecordingPreview({ url, type });
    },
    [clearRecordingPreview],
  );
  useEffect(
    () => () => {
      if (recordingPreviewUrlRef.current) {
        URL.revokeObjectURL(recordingPreviewUrlRef.current);
      }
    },
    [],
  );
  useEffect(() => {
    setIsCameraOn(true);
  }, []);
  const startVideoCapture = useCallback(() => {
    const stream = videoRef.current?.srcObject;
    if (!(stream instanceof MediaStream)) {
      throw new Error("Camera video stream is unavailable");
    }
    if (!window.MediaRecorder) {
      throw new Error("Video recording is not supported in this browser");
    }
    const supportedType = [
      "video/webm;codecs=vp9",
      "video/webm;codecs=vp8",
      "video/webm",
      "video/mp4",
    ].find((type) => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(
      stream,
      supportedType ? { mimeType: supportedType } : undefined,
    );
    videoChunksRef.current = [];
    videoBlobRef.current = null;
    videoRecordingPromiseRef.current = new Promise<Blob>((resolve, reject) => {
      recorder.addEventListener("dataavailable", (event) => {
        if (event.data.size > 0) videoChunksRef.current.push(event.data);
      });
      recorder.addEventListener("stop", () => {
        const blob = new Blob(videoChunksRef.current, {
          type: recorder.mimeType || "video/webm",
        });
        if (blob.size > 0) resolve(blob);
        else reject(new Error("The camera did not produce a video recording"));
      });
      recorder.addEventListener("error", () =>
        reject(new Error("The camera video recording failed")),
      );
    });
    recorder.start(100);
    videoCaptureStartedAtRef.current = Date.now();
    videoRecorderRef.current = recorder;
    videoCaptureTimerRef.current = window.setTimeout(() => {
      const capturedFrames = [...framesRef.current];
      videoCaptureTimerRef.current = null;
      if (capturedFrames.length >= 4) {
        void finishRecordingRef.current?.(capturedFrames);
      } else {
        isRecordingRef.current = false;
        setIsRecording(false);
        updateLabel("Not enough hand movement captured — try again");
        if (batchRef.current.active) {
          stopAutoBatch("Batch stopped: not enough hand movement was captured");
        }
        if (recorder.state === "recording") recorder.stop();
      }
    }, MAX_SIGN_VIDEO_DURATION_MS - LIVE_VIDEO_STOP_BUFFER_MS);
  }, [stopAutoBatch, updateLabel]);
  const startRecording = useCallback(async (countdownSeconds = 3) => {
    if (isRecording || !cameraReadyRef.current) {
      if (!cameraReadyRef.current) {
        updateLabel("Camera is still starting — try again in a moment");
      }
      return;
    }
    clearRecordingPreview();
    updateLabel("Get Ready...");
    setRecordProgress(0);
    framesRef.current = [];
    recognitionFramesRef.current = [];
    streakWordRef.current = null;
    streakCountRef.current = 0;
    lockedWordRef.current = null;
    lockedConfidenceRef.current = 0;
    jitterEventsRef.current = 0;
    wristHistoryRef.current = [];
    handCropBlobRef.current = null;
    handCropCapturedForTakeRef.current = false;
    handCropAttemptInFlightRef.current = false;
    const beginCapture = () => {
      recordingCountdownTimerRef.current = null;
      setCountdown(null);
        try {
          startVideoCapture();
          setIsRecording(true);
          isRecordingRef.current = true;
          updateLabel("Recording...");
        } catch (error) {
          console.error("Could not start camera video recording:", error);
          updateLabel("Video recording unavailable");
          if (batchRef.current.active) {
            stopAutoBatch("Batch stopped: video recording could not start");
          }
          alert(
            error instanceof Error
              ? error.message
              : "Could not start video recording",
          );
        }
    };
    if (countdownSeconds <= 0) {
      beginCapture();
      return;
    }
    let count = countdownSeconds;
    setCountdown(count);
    recordingCountdownTimerRef.current = window.setInterval(() => {
      count--;
      if (count > 0) {
        setCountdown(count);
      } else {
        if (recordingCountdownTimerRef.current !== null) {
          window.clearInterval(recordingCountdownTimerRef.current);
        }
        beginCapture();
      }
    }, 1000);
  }, [
    clearRecordingPreview,
    isRecording,
    startVideoCapture,
    stopAutoBatch,
    updateLabel,
  ]);
  const finishRecording = useCallback(
    async (frames: RecordedFrame[], suppliedVideo?: Blob) => {
      if (finishingRecordingRef.current) return;
      finishingRecordingRef.current = true;
      isRecordingRef.current = false;
      setIsRecording(false);
      if (videoCaptureTimerRef.current !== null) {
        window.clearTimeout(videoCaptureTimerRef.current);
        videoCaptureTimerRef.current = null;
      }
      const elapsed = Date.now() - videoCaptureStartedAtRef.current;
      if (!suppliedVideo && elapsed > 0 && elapsed < MIN_SIGN_VIDEO_DURATION_MS) {
        updateLabel("Finishing 2-second video...");
        await new Promise((resolve) =>
          window.setTimeout(resolve, MIN_SIGN_VIDEO_DURATION_MS - elapsed),
        );
      }
      const recorder = videoRecorderRef.current;
      if (!suppliedVideo && recorder?.state === "recording") recorder.stop();
      if (suppliedVideo) {
        videoBlobRef.current = suppliedVideo;
      } else if (videoRecordingPromiseRef.current) {
        try {
          videoBlobRef.current = await videoRecordingPromiseRef.current;
        } catch (error) {
          console.error("Could not finish camera video recording:", error);
          alert(
            "The gesture video could not be recorded. Please record the gesture again.",
          );
          if (batchRef.current.active) {
            stopAutoBatch("Batch stopped: video recording could not finish");
          }
          finishingRecordingRef.current = false;
          return;
        }
      }
      videoRecorderRef.current = null;
      videoRecordingPromiseRef.current = null;
      if (videoBlobRef.current) {
        setRecordingPreviewFromBlob(videoBlobRef.current, "video");
      }
      setRecordProgress(RECORD_FRAMES);
      setRecordedFeatures(frames.map((f) => f.features));
      setHasRecordedVideo(Boolean(videoBlobRef.current));
      recognitionFramesRef.current = [];
      if (batchRef.current.active && batchRef.current.saved > 0) {
        setShowNameDialog(false);
        setBatchTakeReady(true);
      } else {
        setShowNameDialog(true);
      }
      updateLabel("Recording Complete");
      finishingRecordingRef.current = false;
    },
    [setRecordingPreviewFromBlob, stopAutoBatch, updateLabel],
  );
  useEffect(() => {
    finishRecordingRef.current = finishRecording;
  }, [finishRecording]);
  const processUploadedVideo = useCallback(
    async (file: File) => {
      if (isProcessingUpload || isRecording) return;
      setIsProcessingUpload(true);
      clearRecordingPreview();
      videoBlobRef.current = null;
      setHasRecordedVideo(false);
      setUploadProgress(0);
      updateLabel("Reading video...");
      let objectUrl: string | null = null;
      let holistic: any = null;
      try {
        const video = await loadVideoFile(file);
        objectUrl = video.src;
        const duration = video.duration;
        if (
          !duration ||
          !isFinite(duration) ||
          duration < MIN_SIGN_VIDEO_DURATION_MS / 1000 ||
          duration > MAX_SIGN_VIDEO_DURATION_MS / 1000
        ) {
          alert("Dynamic sign videos must be between 2 and 5 seconds long.");
          return;
        }
        await loadHolisticScript();
        holistic = new Holistic({
          locateFile: (f: string) =>
            `https://cdn.jsdelivr.net/npm/@mediapipe/holistic@0.5.1675471629/${f.replace(/^\/+/, "")}`,
        });
        holistic.setOptions({
          modelComplexity: 1,
          smoothLandmarks: true,
          minDetectionConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
        let latestResults: any = null;
        holistic.onResults((results: any) => {
          latestResults = results;
        });
        const startTime = duration * UPLOAD_TRIM_START;
        const endTime = duration * UPLOAD_TRIM_END;
        const sampledFrames: RecordedFrame[] = [];
        let framesWithHands = 0;
        let midpointCropBlob: Blob | null = null;
        const midpointIndex = Math.floor(RECORD_FRAMES / 2);
        updateLabel("Processing video...");
        for (let i = 0; i < RECORD_FRAMES; i++) {
          const t =
            startTime + ((endTime - startTime) * i) / (RECORD_FRAMES - 1);
          await seekVideoTo(video, t);
          latestResults = null;
          await holistic.send({ image: video });
          // holistic.send() resolves once processing for this frame is
          // done, but onResults can fire a tick after that in some
          // builds — a couple of rAF ticks of slack keeps this robust
          // without a fixed arbitrary timeout.
          for (let wait = 0; wait < 5 && !latestResults; wait++) {
            await new Promise((r) => requestAnimationFrame(r));
          }
          setUploadProgress(i + 1);
          if (!latestResults) continue;
          const results = latestResults;
          const hasHands =
            (results.leftHandLandmarks && results.leftHandLandmarks.length > 0) ||
            (results.rightHandLandmarks && results.rightHandLandmarks.length > 0);
          const features = extractFeatures(
            results.poseLandmarks,
            results.leftHandLandmarks,
            results.rightHandLandmarks,
            results.faceLandmarks || [],
          );
          if (!features) continue;
          if (hasHands) framesWithHands++;
          sampledFrames.push({ timestamp: Date.now(), features });
          if (
            !midpointCropBlob &&
            hasHands &&
            Math.abs(i - midpointIndex) <= HAND_CROP_RETRY_WINDOW
          ) {
            // A single exact-midpoint attempt could land on one bad frame
            // (motion blur, hand mid-transition) and silently end up with
            // no crop for the whole take. Retrying across a small window
            // of frames around the midpoint — stopping as soon as one
            // succeeds — makes that failure mode far less likely without
            // scanning the entire (potentially long) uploaded clip.
            const handLandmarks =
              results.rightHandLandmarks?.length >=
              (results.leftHandLandmarks?.length ?? 0)
                ? results.rightHandLandmarks
                : results.leftHandLandmarks;
            const box = await resolveHandBox(video, handLandmarks);
            if (box) {
              try {
                midpointCropBlob = await captureHandCropBlob(video, box);
              } catch (err) {
                console.warn("Hand-crop capture from video failed:", err);
              }
            }
          }
        }
        if (
          sampledFrames.length < RECORD_FRAMES * 0.5 ||
          framesWithHands < sampledFrames.length * MIN_HAND_FRAME_FRACTION
        ) {
          alert(
            "Couldn't find a hand clearly visible through most of this video. " +
              "Try a clip where the hand stays in frame for the whole sign, or record live instead.",
          );
          updateLabel("Waiting...");
          return;
        }
        handCropBlobRef.current = midpointCropBlob;
        handCropCapturedForTakeRef.current = true;
        await finishRecording(sampledFrames, file);
      } catch (err) {
        console.error("Video upload processing failed:", err);
        alert("Couldn't process this video. Try a different file or record live.");
        updateLabel("Waiting...");
      } finally {
        holistic?.close?.();
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        setIsProcessingUpload(false);
        setUploadProgress(0);
      }
    },
    [
      clearRecordingPreview,
      isProcessingUpload,
      isRecording,
      finishRecording,
      updateLabel,
    ],
  );
  // Image-import path: lets an admin/teacher save a still photo of a hand
  // shape as a reference sample. A photo has no motion, so it can only be a
  // "static" take (one frame). Same downstream flow as a video or live take.
  const processUploadedImage = useCallback(
    async (file: File) => {
      if (isProcessingUpload || isRecording) return;
      setIsProcessingUpload(true);
      clearRecordingPreview();
      videoBlobRef.current = null;
      setHasRecordedVideo(false);
      updateLabel("Reading image...");
      let objectUrl: string | null = null;
      try {
        const image = await loadImageFile(file);
        objectUrl = image.src;
        updateLabel("Detecting hand...");
        const extraction = await extractFeaturesFromImage(image);
        if (!extraction) {
          alert(
            "Couldn't find a hand clearly visible in this image. " +
              "Use a clear, upright photo with the whole hand in frame, or record live instead.",
          );
          updateLabel("Waiting...");
          return;
        }
        setRecordingPreviewFromBlob(file, "image");
        // Optional reference thumbnail; a failed crop never blocks the take.
        const box = computeHandBoundingBox(
          pickDominantHandLandmarks(extraction.leftHand, extraction.rightHand),
          image.naturalWidth,
          image.naturalHeight,
        );
        handCropBlobRef.current = box ? await cropImageToBlob(image, box) : null;
        handCropCapturedForTakeRef.current = true;
        videoBlobRef.current = null;
        setHasRecordedVideo(false);
        setGestureType("static");
        await finishRecording([
          { timestamp: Date.now(), features: extraction.features },
        ]);
      } catch (err) {
        console.error("Image upload processing failed:", err);
        alert("Couldn't process this image. Try a different file or record live.");
        updateLabel("Waiting...");
      } finally {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        setIsProcessingUpload(false);
      }
    },
    [
      clearRecordingPreview,
      isProcessingUpload,
      isRecording,
      finishRecording,
      setRecordingPreviewFromBlob,
      updateLabel,
    ],
  );
  const beginAutoBatch = useCallback(() => {
    if (batchCount < 2 || isSavingRef.current) return;
    if (!gestureName.trim()) {
      alert("Enter gesture name");
      return;
    }
    if (recordedFeatures.length === 0) {
      alert("No recorded gesture data");
      return;
    }
    batchRef.current = {
      active: true,
      saved: 0,
      total: batchCount,
      interval: batchInterval,
    };
    setBatchProgress({
      saved: 0,
      total: batchCount,
      waiting: false,
      interval: batchInterval,
    });
    void saveRecordedGestureRef.current?.();
  }, [batchCount, batchInterval, gestureName, recordedFeatures.length]);
  const saveRecordedGesture = useCallback(async () => {
    // Synchronous guard — see isSavingRef above. Must be the very first
    // thing in the function, before validation or any state read, so a
    // second overlapping click can never reach the network calls below.
    if (isSavingRef.current) return;
    if (!gestureName.trim()) {
      alert("Enter gesture name");
      return;
    }
    if (recordedFeatures.length === 0) {
      alert("No recorded gesture data");
      return;
    }
    // Set before anything async so the button visibly reacts the instant
    // it's clicked — the network calls below (consistency-check especially)
    // are what were making the button feel unresponsive, not the save
    // itself. This doesn't make the calls faster; it makes the click feel
    // instant regardless of how long they take.
    isSavingRef.current = true;
    setIsSaving(true);
    let saved = false;
    const wasAutomaticBatchTake = batchAutoSaveInFlightRef.current;
    try {
      let translations: Record<string, string>;
      try {
        const parsedTranslations: unknown = JSON.parse(translationsInput);
        if (
          !parsedTranslations ||
          typeof parsedTranslations !== "object" ||
          Array.isArray(parsedTranslations) ||
          Object.values(parsedTranslations).some(
            (value) => typeof value !== "string",
          )
        ) {
          throw new Error("Translations must be a language-to-text JSON object.");
        }
        translations = {};
        for (const [language, value] of Object.entries(parsedTranslations)) {
          if (typeof value !== "string") {
            throw new Error("Every translation must be text.");
          }
          if (language.trim() && value.trim()) {
            translations[language.trim()] = value.trim();
          }
        }
      } catch {
        alert(
          'Translations must be valid JSON, for example {"Tagalog":"tubig","Cebuano":"tubig"}.',
        );
        return;
      }
      // Timing instrumentation — see gesture-save latency investigation.
      // Logs to the browser console so the two calls' real durations are
      // visible once this runs against the actual Render backend (can't be
      // measured from this sandbox — no network path to it).
      const consistencyStart = performance.now();
      const consistency = await checkGestureConsistency(
        gestureName,
        recordedFeatures,
      );
      console.log(
        `[gesture-save-timing] consistency-check: ${Math.round(performance.now() - consistencyStart)}ms`,
      );
      const existingType = consistency.existingGestureType ?? null;
      existingGestureTypeRef.current = existingType;
      if (existingType && existingType !== gestureType) {
        alert(
          `"${gestureName.trim()}" already has recordings saved as "${existingType}". ` +
            `Switch the toggle to "${existingType}" to add to this word, or use a different word.`,
        );
        setGestureType(existingType);
        return;
      }
      if (consistency.isOutlier) {
        const proceed = window.confirm(
          `This recording looks noticeably different from your other "${gestureName.trim()}" recordings ` +
            `(distance ${consistency.distance} vs. usual spread ${consistency.existingSpread}). ` +
            `Save it anyway, or cancel and retake?`,
        );
        if (!proceed) return;
      }
      if (gestureType === "dynamic") {
        if (!videoBlobRef.current) {
          alert(
            "Dynamic gestures need a 2-to-5-second video. Record or upload a video before saving.",
          );
          return;
        }
        const videoType = videoBlobRef.current.type || "video/webm";
        const extension = videoType.includes("mp4") ? "mp4" : "webm";
        const videoFile = new File(
          [videoBlobRef.current],
          `${gestureName.trim()}.${extension}`,
          { type: videoType },
        );
        try {
          await uploadRecordedSignVideo(videoFile, {
            word: gestureName.trim(),
            language: "FSL",
          });
        } catch (error) {
          console.error("Could not save dynamic sign video:", error);
          alert(
            `The gesture video could not be uploaded: ${error instanceof Error ? error.message : "unknown error"}`,
          );
          return;
        }
      }
      // Save immediately once consistency-check has cleared — the hand-crop
      // upload no longer blocks this. It has no timeout of its own (unlike
      // every other call here) and stalling on it was the actual source of
      // the ~1 minute "gesture save" delay, since it used to run before
      // this call rather than after it.
      const saveStart = performance.now();
      const saveResult = await saveGesture({
        word: gestureName.trim(),
        language: "FSL",
        gestureType,
        features: averageFeatureFrames(recordedFeatures),
        sequence: recordedFeatures,
        frameCount: recordedFeatures.length,
        translations,
        aliases: aliasesInput
          .split(",")
          .map((alias) => alias.trim())
          .filter(Boolean),
      });
      console.log(
        `[gesture-save-timing] save gesture: ${Math.round(performance.now() - saveStart)}ms`,
      );
      if (!saveResult.success || !saveResult.gesture?.id) {
        alert(`Failed to save gesture: ${saveResult.error ?? "unknown error"}`);
        return;
      }
      saved = true;
      // Fire-and-forget: upload the hand-shape crop and attach it to the
      // gesture we just created, in the background. See
      // uploadAndAttachHandCrop above for failure handling.
      const hadHandCrop = Boolean(handCropBlobRef.current);
      if (handCropBlobRef.current) {
        void uploadAndAttachHandCrop(
          saveResult.gesture.id,
          handCropBlobRef.current,
        );
      }
      const newCount = recordingsForCurrentWord + 1;
      setRecordingsForCurrentWord(newCount);
      // Only static (handshape) takes need a hand crop — it's shown to
      // admins/teachers as a reference thumbnail in the sign library. A
      // missing crop on a dynamic (DTW) take is expected and fine, since
      // dynamic signs are matched on the landmark sequence alone. Without
      // this warning, a take with a failed/skipped crop capture (see
      // resolveHandBox()'s retry logic above) would save successfully with
      // zero visible indication that no reference image exists for it.
      const cropWarning =
        gestureType === "static" && !hadHandCrop
          ? "\n\n⚠️ No hand-shape image was captured for this take — there won't be a reference thumbnail for it. Consider re-recording with the hand more centered and steady."
          : "";
      if (batchRef.current.active) {
        const batch = batchRef.current;
        batch.saved += 1;
        setBatchProgress({
          saved: batch.saved,
          total: batch.total,
          waiting: batch.saved < batch.total,
          interval: batch.interval,
        });
        if (batch.saved < batch.total) {
          setShowNameDialog(false);
          setRecordedFeatures([]);
          videoBlobRef.current = null;
          setHasRecordedVideo(false);
          clearRecordingPreview();
          framesRef.current = [];
          recognitionFramesRef.current = [];
          handCropBlobRef.current = null;
          handCropCapturedForTakeRef.current = false;
          handCropAttemptInFlightRef.current = false;
          updateLabel(`Saved ${batch.saved}/${batch.total} takes`);
          if (!cameraReadyRef.current) {
            stopAutoBatch("Batch stopped: camera is not ready");
            alert("The batch stopped because the camera is no longer ready.");
            return;
          }
          batchWaitTimerRef.current = window.setTimeout(() => {
            batchWaitTimerRef.current = null;
            if (!batchRef.current.active) return;
            setBatchProgress({
              saved: batchRef.current.saved,
              total: batchRef.current.total,
              waiting: false,
              interval: batchRef.current.interval,
            });
            void startRecording(0);
          }, batch.interval * 1000);
        } else {
          stopAutoBatch();
          setShowNameDialog(false);
          setRecordedFeatures([]);
          setGestureType("dynamic");
          videoBlobRef.current = null;
          setHasRecordedVideo(false);
          clearRecordingPreview();
          existingGestureTypeRef.current = null;
          framesRef.current = [];
          recognitionFramesRef.current = [];
          updateLabel("Batch complete");
          alert(
            `Batch complete: saved ${batch.saved} takes for "${gestureName.trim()}".${cropWarning}`,
          );
        }
      } else {
        if (newCount < RECOMMENDED_RECORDINGS) {
          alert(
            `Gesture saved! (${newCount}/${RECOMMENDED_RECORDINGS} recordings for "${gestureName.trim()}") — record ${RECOMMENDED_RECORDINGS - newCount} more clean repetitions. Keep the meaning-defining finger direction and palm orientation the same; include both hands only if either hand should count as this sign.${cropWarning}`,
          );
        } else {
          alert(
            `Gesture saved! "${gestureName.trim()}" now has ${newCount} recordings — should be stable.${cropWarning}`,
          );
        }
        setShowNameDialog(false);
        setRecordedFeatures([]);
        setGestureType("dynamic");
        videoBlobRef.current = null;
        setHasRecordedVideo(false);
        clearRecordingPreview();
        existingGestureTypeRef.current = null;
        framesRef.current = [];
        recognitionFramesRef.current = [];
        updateLabel("Waiting...");
      }
    } catch (err) {
      console.error(err);
      alert("Failed to save gesture");
    } finally {
      if (!saved && batchRef.current.active) {
        stopAutoBatch("Batch stopped; review or retake this recording");
        if (wasAutomaticBatchTake) setShowNameDialog(true);
      }
      batchAutoSaveInFlightRef.current = false;
      isSavingRef.current = false;
      setIsSaving(false);
    }
  }, [
    gestureName,
    gestureType,
    recordedFeatures,
    recordingsForCurrentWord,
    translationsInput,
    aliasesInput,
    clearRecordingPreview,
    startRecording,
    stopAutoBatch,
    updateLabel,
  ]);
  useEffect(() => {
    saveRecordedGestureRef.current = saveRecordedGesture;
  }, [saveRecordedGesture]);
  useEffect(() => {
    if (!batchTakeReady || !batchRef.current.active) return;
    setBatchTakeReady(false);
    batchAutoSaveInFlightRef.current = true;
    void saveRecordedGestureRef.current?.();
  }, [batchTakeReady]);
  useEffect(() => {
    if (!isCameraOn || !videoRef.current || !canvasRef.current) return;
    holisticClosedRef.current = false;
    cameraReadyRef.current = false;
    setIsCameraReady(false);
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    let stopped = false;
    let cameraStream: MediaStream | null = null;
    let frameHandle: number | null = null;
    let holistic: any = null;
    // Kick off the YOLO model fetch in parallel with Holistic init (no-op
    // if YOLO_HAND_DETECTOR_CONFIG.ENABLED is false).
    preloadYoloHandDetector();
    const initializeCamera = async () => {
      try {
        await loadHolisticScript();
        if (stopped) return;
        holistic = new Holistic({
          locateFile: (file: string) =>
            `https://cdn.jsdelivr.net/npm/@mediapipe/holistic@0.5.1675471629/${file.replace(/^\/+/, "")}`,
        });
        holistic.setOptions({
          modelComplexity: 0,
          smoothLandmarks: true,
          minDetectionConfidence: 0.4,
          minTrackingConfidence: 0.35,
        });
        holistic.onResults(async (results: any) => {
      if (stopped) return;
      try {
        if (ctx) {
          const w = video.videoWidth || 640;
          const h = video.videoHeight || 480;
          if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
          }
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          drawSkeleton(ctx, results);
        }
        const foundHand =
          (results.leftHandLandmarks?.length ?? 0) > 0 ||
          (results.rightHandLandmarks?.length ?? 0) > 0;
        if (handDetectedRef.current !== foundHand) {
          handDetectedRef.current = foundHand;
          setHandDetected(foundHand);
        }
        const features = extractFeatures(
          results.poseLandmarks,
          results.leftHandLandmarks,
          results.rightHandLandmarks,
          results.faceLandmarks || [],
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
          recognitionFramesRef.current.push({
            timestamp: Date.now(),
            features,
          });
          if (recognitionFramesRef.current.length > RECORD_FRAMES) {
            recognitionFramesRef.current.shift();
          }
        }
        const previewHasHands =
          (results.leftHandLandmarks &&
            results.leftHandLandmarks.length > 0) ||
          (results.rightHandLandmarks &&
            results.rightHandLandmarks.length > 0);
        {
          setCaptureWarning(
            getCaptureWarning(
              results.poseLandmarks,
              previewHasHands,
              wristHistoryRef.current,
              isRecordingRef.current,
              (results.faceLandmarks?.length ?? 0) > 0,
            ),
          );
        }
        if (features && isRecordingRef.current) {
          const hasHands =
            features.left_hand_open !== undefined &&
            ((results.leftHandLandmarks &&
              results.leftHandLandmarks.length > 0) ||
              (results.rightHandLandmarks &&
                results.rightHandLandmarks.length > 0));
          if (hasHands) {
            wristHistoryRef.current.push(wristSnapshot(features));
            if (wristHistoryRef.current.length > 3) {
              wristHistoryRef.current.shift();
            }
            const isGlitch = isTrackingGlitch(wristHistoryRef.current);
            if (isGlitch) {
              jitterEventsRef.current += 1;
              if (jitterEventsRef.current > MAX_JITTER_EVENTS_PER_TAKE) {
                isRecordingRef.current = false;
                setIsRecording(false);
                framesRef.current = [];
                setRecordProgress(0);
                jitterEventsRef.current = 0;
                updateLabel(
                  "Recording unstable — hold your hand steady and try again",
                );
                return;
              }
            } else {
              framesRef.current.push({
                timestamp: Date.now(),
                features,
              });
              setRecordProgress(framesRef.current.length);
              // Capture the hand-shape crop once per take, retried on every
              // incoming frame from the temporal midpoint onward (not just
              // a single attempt) until one succeeds or the take ends —
              // resolveHandBox() can legitimately come back empty on any
              // one frame (hand mid-blink of motion blur, landmarks not
              // detected that exact instant), and a single-shot attempt
              // was silently leaving handCropBlobRef null for the whole
              // take whenever that one frame didn't cooperate. Guarded by
              // handCropAttemptInFlightRef so overlapping frames don't
              // kick off concurrent resolveHandBox() calls.
              if (
                !handCropCapturedForTakeRef.current &&
                !handCropAttemptInFlightRef.current &&
                framesRef.current.length >= Math.floor(RECORD_FRAMES / 2)
              ) {
                handCropAttemptInFlightRef.current = true;
                const handLandmarks =
                  results.rightHandLandmarks?.length >=
                  (results.leftHandLandmarks?.length ?? 0)
                    ? results.rightHandLandmarks
                    : results.leftHandLandmarks;
                resolveHandBox(video, handLandmarks)
                  .then((box) => {
                    if (!box) return null;
                    return captureHandCropBlob(video, box);
                  })
                  .then((blob) => {
                    if (blob) {
                      handCropBlobRef.current = blob;
                      handCropCapturedForTakeRef.current = true;
                    }
                    // No blob this frame — leave the "captured" flag false
                    // so the next frame retries automatically.
                  })
                  .catch((err) =>
                    console.warn("Hand-crop capture failed:", err),
                  )
                  .finally(() => {
                    handCropAttemptInFlightRef.current = false;
                  });
              }
              if (framesRef.current.length >= RECORD_FRAMES) {
                await finishRecording([...framesRef.current]);
              }
            }
          }
        }
        if (
          features &&
          previewHasHands &&
          !isRecordingRef.current &&
          !recognitionLockRef.current
        ) {
          const now = Date.now();
          if (now - recognitionCooldownRef.current > RECOGNITION_INTERVAL) {
            recognitionCooldownRef.current = now;
            recognitionLockRef.current = true;
            try {
              const result = await recognize({
                features,
                sequence: recognitionFramesRef.current,
                gestureType: "dynamic",
              });
              if (result?.recognized && result.word) {
                const confidence = result.confidence ?? 0;
                if (streakWordRef.current === result.word) {
                  streakCountRef.current += 1;
                } else {
                  streakWordRef.current = result.word;
                  streakCountRef.current = 1;
                }
                if (streakCountRef.current >= CONSECUTIVE_MATCH_THRESHOLD) {
                  const isSameAsLocked = lockedWordRef.current === result.word;
                  const noWordLocked = lockedWordRef.current === null;
                  const clearlyBetter =
                    confidence >=
                    lockedConfidenceRef.current + SWITCH_CONFIDENCE_MARGIN;
                  if (isSameAsLocked || noWordLocked || clearlyBetter) {
                    lockedWordRef.current = result.word;
                    lockedConfidenceRef.current = confidence;
                    updateLabel(`${result.word} (${confidence}%)`);
                  }
                }
              } else {
                streakWordRef.current = null;
                streakCountRef.current = 0;
              }
            } catch (err) {
              console.error("Recognition error:", err);
            } finally {
              recognitionLockRef.current = false;
            }
          }
        }
        if (
          !isRecordingRef.current &&
          currentLabelRef.current === "Waiting..." &&
          results.poseLandmarks
        ) {
          const pose = detectPoseGesture(results.poseLandmarks);
          if (pose && pose !== "detecting") {
            updateLabel(pose);
          }
        }
      } catch (err) {
        console.error("Error in holistic results:", err);
      }
        });
        cameraStream = await openCameraStream(video, selectedDeviceId);
        if (stopped) {
          closeCameraStream(video, cameraStream);
          return;
        }
        void refreshDevices();
        const sendNextFrame = async () => {
          if (stopped || holisticClosedRef.current || !holistic) return;
          if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
            try {
              await holistic.send({ image: video });
            } catch (error) {
              console.warn("Holistic frame processing failed:", error);
              if (!stopped) {
                setCaptureWarning(
                  "Camera frames could not be processed. Check the selected camera and try again.",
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
        if (!stopped && !holisticClosedRef.current) {
          cameraReadyRef.current = true;
          setIsCameraReady(true);
          updateLabel("Waiting...");
        }
      } catch (error) {
        console.error("Could not initialize the admin recording camera:", error);
        cameraReadyRef.current = false;
        if (!stopped) {
          setIsCameraReady(false);
          const message =
            error instanceof Error ? error.message : "Camera access failed";
          setCaptureWarning(
            `${message} Check camera permission or choose another camera source.`,
          );
          updateLabel("Camera could not start — choose a camera and retry");
        }
      }
    };
    void initializeCamera();
    return () => {
      stopped = true;
      cameraReadyRef.current = false;
      setIsCameraReady(false);
      handDetectedRef.current = false;
      if (frameHandle !== null) window.cancelAnimationFrame(frameHandle);
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
      closeCameraStream(video, cameraStream);
      holisticClosedRef.current = true;
      holistic?.close();
    };
  }, [
    isCameraOn,
    finishRecording,
    refreshDevices,
    selectedDeviceId,
    updateLabel,
  ]);
  return (
    <div style={styles.page}>
      <div style={styles.headerRow}>
        <div style={styles.headerLeft}>
          <span style={styles.liveDot(isCameraOn)} />
          <h2 style={styles.headerTitle}>{currentLabel}</h2>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            ref={fileInputRef}
            type="file"
            accept="video/*,image/*"
            style={{ display: "none" }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              if (file.type.startsWith("image/")) void processUploadedImage(file);
              else void processUploadedVideo(file);
            }}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isProcessingUpload || isRecording}
            style={styles.toggleBtn(false)}
          >
            {isProcessingUpload
              ? `Processing ${uploadProgress}/${RECORD_FRAMES}...`
              : "Upload Video / Image"}
          </button>
          <button
            onClick={() => {
              if (isCameraOn && batchRef.current.active) {
                stopAutoBatch("Auto-registering stopped because the camera was closed");
              }
              setIsCameraOn((v) => !v);
            }}
            disabled={isProcessingUpload}
            style={styles.toggleBtn(isCameraOn)}
          >
            {isCameraOn ? "Close Camera" : "Open Camera"}
          </button>
        </div>
      </div>

      <div style={{ margin: "10px 0 16px" }}>
        <CameraSourceSelector
          devices={devices}
          selectedDeviceId={selectedDeviceId}
          onChange={(deviceId) => {
            setIsCameraReady(false);
            setCaptureWarning(null);
            updateLabel("Switching camera...");
            setSelectedDeviceId(deviceId);
          }}
          onRefresh={() => void refreshDevices()}
          disabled={isRecording}
          error={deviceError}
        />
      </div>

      <p style={styles.recordingForText}>
        Upload a 2-to-5-second video for dynamic motion signs, or an image for a static hand shape.
      </p>

      {gestureName && (
        <p style={styles.recordingForText}>
          Recording for:{" "}
          <strong
            style={{
              color: "#fff",
            }}
          >
            {gestureName}
          </strong>{" "}
          <span style={styles.badge}>
            {recordingsForCurrentWord}/{RECOMMENDED_RECORDINGS}
          </span>
        </p>
      )}

      {isCameraOn ? (
        <div style={styles.cameraCard}>
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            style={styles.video}
          />
          <canvas ref={canvasRef} style={styles.canvas} />

          <div style={styles.topScrim} />
          <div style={styles.bottomScrim} />
          <div style={styles.handStatus}>
            {handDetected ? "Hand landmarks detected" : "Show your hand in view"}
          </div>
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

          {captureWarning && (
            <div style={styles.captureWarningBanner}>⚠ {captureWarning}</div>
          )}

          <button
            onClick={() => void startRecording()}
            disabled={isRecording || !isCameraReady}
            style={styles.recordBtn(isRecording)}
          >
            <span style={styles.recordDot(isRecording)} />
            {isRecording
              ? `Recording ${recordProgress}/${RECORD_FRAMES}`
              : isCameraReady
                ? "Record Gesture"
                : "Starting Camera..."}
          </button>

          {isRecording && (
            <div style={styles.progressTrack}>
              <div
                style={{
                  ...styles.progressFill,
                  width: `${(recordProgress / RECORD_FRAMES) * 100}%`,
                }}
              />
            </div>
          )}

          {countdown !== null && (
            <div style={styles.countdownOverlay}>
              <span style={styles.countdownNumber}>{countdown}</span>
            </div>
          )}
        </div>
      ) : (
        <div style={styles.cameraOffCard}>
          <div style={styles.cameraOffIcon}>📷</div>
          <p style={styles.cameraOffText}>Camera is off</p>
          <p style={styles.cameraOffSubtext}>
            Click "Open Camera" to begin recording signs.
          </p>
        </div>
      )}

      {batchProgress && (
        <div style={styles.batchStatus}>
          Auto-registering: {batchProgress.saved}/{batchProgress.total} saved
          {batchProgress.waiting
            ? ` — next take starts in ${batchProgress.interval} seconds`
            : isRecording
              ? ` — recording take ${batchProgress.saved + 1}`
              : ""}
          {!isSaving && (
            <button
              type="button"
              onClick={() => stopAutoBatch("Auto-registering stopped")}
              style={styles.batchStopBtn}
            >
              Stop batch
            </button>
          )}
        </div>
      )}

      {showNameDialog && (
        <div style={styles.modalOverlay}>
          <div style={styles.modalCard}>
            <h3 style={styles.modalTitle}>Save Gesture</h3>
            {recordingPreview && (
              <div style={styles.recordingPreview}>
                {recordingPreview.type === "video" ? (
                  <video
                    controls
                    playsInline
                    preload="metadata"
                    src={recordingPreview.url}
                    style={styles.recordingPreviewMedia}
                  />
                ) : (
                  <img
                    src={recordingPreview.url}
                    alt="Recorded gesture preview"
                    style={styles.recordingPreviewMedia}
                  />
                )}
              </div>
            )}
            <p style={styles.modalTip}>
              Review this take before saving. If the hand shape or motion is
              wrong, choose Retake and record it again.
            </p>
            <p style={styles.modalTip}>
              The recognizer compares up to ten recordings. Keep the
              meaning-defining finger direction and palm orientation the same;
              include both hands only if either hand should count as this sign.
            </p>

            <input
              autoFocus
              type="text"
              value={gestureName}
              disabled={isSaving || Boolean(batchProgress)}
              onChange={(e) => {
                const newName = e.target.value;
                if (newName.trim() !== gestureName.trim()) {
                  setRecordingsForCurrentWord(0);
                  setTranslationsInput("{}");
                  setAliasesInput("");
                }
                setGestureName(newName);
              }}
              placeholder="e.g. HELLO"
              style={styles.modalInput}
            />

            <label style={{ display: "grid", gap: 6, marginBottom: 12 }}>
              <span style={styles.modalTip}>
                Translations by language (optional JSON object)
              </span>
              <textarea
                value={translationsInput}
                disabled={isSaving || Boolean(batchProgress)}
                onChange={(event) => setTranslationsInput(event.target.value)}
                placeholder='{"Tagalog":"tubig","Cebuano":"tubig"}'
                aria-label="Translations by language in JSON format"
                rows={2}
                style={{ ...styles.modalInput, marginBottom: 0, resize: "vertical" }}
              />
            </label>
            <label style={{ display: "grid", gap: 6, marginBottom: 16 }}>
              <span style={styles.modalTip}>Alternate spoken words (optional)</span>
              <input
                type="text"
                value={aliasesInput}
                disabled={isSaving || Boolean(batchProgress)}
                onChange={(event) => setAliasesInput(event.target.value)}
                placeholder="Alternate words, separated by commas"
                aria-label="Alternate spoken words"
                style={{ ...styles.modalInput, marginBottom: 0 }}
              />
            </label>

            <div style={styles.gestureTypeRow}>
              {(["dynamic", "static"] as const).map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => setGestureType(type)}
                  disabled={
                    (isSaving || Boolean(batchProgress)) ||
                    (type === "dynamic" && !hasRecordedVideo)
                  }
                  title={
                    type === "dynamic" && !hasRecordedVideo
                      ? "Record or upload a 2-to-5-second video first"
                      : undefined
                  }
                  style={{
                    ...styles.gestureTypeBtn,
                    ...(gestureType === type
                      ? styles.gestureTypeBtnActive
                      : {}),
                    ...(type === "dynamic" && !hasRecordedVideo
                      ? { opacity: 0.5, cursor: "not-allowed" }
                      : {}),
                  }}
                >
                  {type === "dynamic" ? "Dynamic (motion)" : "Static (handshape)"}
                </button>
              ))}
            </div>
            <p style={styles.modalTip}>
              A word is always one or the other — pick "Static" only for
              signs that are a single held handshape with no movement.
              Dynamic signs require a 2-to-5-second video.
            </p>

            <div style={styles.batchOptions}>
              <label style={styles.batchField}>
                <span>Total takes to auto-record (includes this take)</span>
                <select
                  value={batchCount}
                  disabled={isSaving || Boolean(batchProgress)}
                  onChange={(event) => setBatchCount(Number(event.target.value))}
                  style={styles.batchSelect}
                >
                  {Array.from({ length: 10 }, (_, index) => index + 1).map(
                    (count) => (
                      <option key={count} value={count}>
                        {count}
                      </option>
                    ),
                  )}
                </select>
              </label>
              <label style={styles.batchField}>
                <span>Wait between takes</span>
                <select
                  value={batchInterval}
                  disabled={isSaving || Boolean(batchProgress)}
                  onChange={(event) => setBatchInterval(Number(event.target.value))}
                  style={styles.batchSelect}
                >
                  {[3, 4, 5].map((seconds) => (
                    <option key={seconds} value={seconds}>
                      {seconds} seconds
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p style={styles.modalTip}>
              The current take is first. The remaining takes start and save
              automatically with the same word, type, translations, and aliases;
              no more button presses are needed.
            </p>

            <div style={styles.modalActions}>
              {batchCount > 1 && (
                <button
                  type="button"
                  onClick={beginAutoBatch}
                  disabled={isSaving}
                  style={{
                    ...styles.modalSaveBtn,
                    ...(isSaving ? styles.modalSaveBtnDisabled : {}),
                  }}
                >
                  {isSaving
                    ? "Saving..."
                    : `Save & auto-record ${batchCount} takes`}
                </button>
              )}
              <button
                onClick={() => {
                  stopAutoBatch();
                  setShowNameDialog(false);
                  setRecordedFeatures([]);
                  setHasRecordedVideo(false);
                  videoBlobRef.current = null;
                  clearRecordingPreview();
                  setRecordProgress(0);
                  setGestureType("dynamic");
                  existingGestureTypeRef.current = null;
                  framesRef.current = [];
                  recognitionFramesRef.current = [];
                  handCropBlobRef.current = null;
                  handCropCapturedForTakeRef.current = false;
                  handCropAttemptInFlightRef.current = false;
                }}
                disabled={isSaving}
                style={styles.modalCancelBtn}
              >
                Retake
              </button>
              <button
                onClick={saveRecordedGesture}
                disabled={isSaving}
                style={{
                  ...styles.modalSaveBtn,
                  ...(isSaving ? styles.modalSaveBtnDisabled : {}),
                }}
              >
                {isSaving ? "Saving..." : "Save Gesture"}
              </button>
              <button
                onClick={() => {
                  stopAutoBatch();
                  setShowNameDialog(false);
                  setGestureName("");
                  setRecordedFeatures([]);
                  setHasRecordedVideo(false);
                  videoBlobRef.current = null;
                  clearRecordingPreview();
                  setRecordingsForCurrentWord(0);
                  setGestureType("dynamic");
                  existingGestureTypeRef.current = null;
                  framesRef.current = [];
                  recognitionFramesRef.current = [];
                  handCropBlobRef.current = null;
                  handCropCapturedForTakeRef.current = false;
                  handCropAttemptInFlightRef.current = false;
                }}
                disabled={isSaving}
                style={styles.modalCancelBtn}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
const styles = {
  page: {
    width: "100%",
    margin: "0 auto",
    fontFamily: "'Segoe UI', system-ui, sans-serif",
  } as React.CSSProperties,
  headerRow: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 14,
  } as React.CSSProperties,
  headerLeft: {
    display: "flex",
    alignItems: "center",
    gap: 10,
  } as React.CSSProperties,
  liveDot: (active: boolean): React.CSSProperties => ({
    width: 10,
    height: 10,
    borderRadius: "50%",
    background: active ? "#00e676" : "#555",
    boxShadow: active ? "0 0 8px #00e676" : "none",
    transition: "all 0.3s ease",
  }),
  headerTitle: {
    margin: 0,
    color: "#fff",
    fontSize: 19,
    fontWeight: 600,
    letterSpacing: 0.2,
  } as React.CSSProperties,
  toggleBtn: (active: boolean): React.CSSProperties => ({
    padding: "9px 18px",
    borderRadius: 10,
    border: "1px solid rgba(255,255,255,0.12)",
    background: active ? "rgba(255,68,68,0.12)" : "rgba(0,204,102,0.12)",
    color: active ? "#ff6b6b" : "#00cc66",
    fontWeight: 600,
    fontSize: 13.5,
    cursor: "pointer",
    transition: "all 0.2s ease",
  }),
  recordingForText: {
    fontSize: 13,
    color: "#999",
    marginBottom: 12,
  } as React.CSSProperties,
  batchStatus: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    margin: "10px 0",
    padding: "10px 12px",
    borderRadius: 8,
    background: "#182338",
    color: "#e2e8f0",
    fontSize: 13,
  } as React.CSSProperties,
  batchStopBtn: {
    padding: "6px 10px",
    border: "1px solid rgba(255,255,255,0.2)",
    borderRadius: 6,
    color: "#fff",
    background: "#7f1d1d",
    cursor: "pointer",
  } as React.CSSProperties,
  badge: {
    display: "inline-block",
    padding: "2px 8px",
    borderRadius: 999,
    background: "rgba(0,204,102,0.15)",
    color: "#00cc66",
    fontSize: 11.5,
    fontWeight: 700,
    marginLeft: 6,
  } as React.CSSProperties,
  cameraCard: {
    position: "relative",
    width: "100%",
    height: "clamp(520px, 72vh, 700px)",
    background: "#0b0b14",
    borderRadius: 20,
    overflow: "hidden",
    border: "1px solid rgba(255,255,255,0.08)",
    boxShadow:
      "0 10px 40px rgba(0,0,0,0.55), inset 0 0 0 1px rgba(255,255,255,0.03)",
  } as React.CSSProperties,
  video: {
    width: "100%",
    height: "100%",
    objectFit: "cover",
    transform: "scaleX(-1)",
    display: "block",
  } as React.CSSProperties,
  canvas: {
    position: "absolute",
    top: 0,
    left: 0,
    width: "100%",
    height: "100%",
    objectFit: "cover",
    pointerEvents: "none",
    zIndex: 2,
    transform: "scaleX(-1)",
  } as React.CSSProperties,
  handStatus: {
    position: "absolute",
    top: 16,
    right: 16,
    zIndex: 12,
    padding: "7px 12px",
    borderRadius: 999,
    color: "#f8fafc",
    background: "rgba(15, 23, 42, 0.78)",
    border: "1px solid rgba(255,255,255,0.28)",
    fontSize: 12,
    fontWeight: 700,
    pointerEvents: "none",
  } as React.CSSProperties,
  topScrim: {
    position: "absolute",
    top: 0,
    left: 0,
    width: "100%",
    height: 90,
    background: "linear-gradient(180deg, rgba(0,0,0,0.55), rgba(0,0,0,0))",
    zIndex: 3,
    pointerEvents: "none",
  } as React.CSSProperties,
  bottomScrim: {
    position: "absolute",
    bottom: 0,
    left: 0,
    width: "100%",
    height: 110,
    background: "linear-gradient(0deg, rgba(0,0,0,0.6), rgba(0,0,0,0))",
    zIndex: 3,
    pointerEvents: "none",
  } as React.CSSProperties,
  captureWarningBanner: {
    position: "absolute",
    top: 66,
    left: 12,
    right: 12,
    zIndex: 10,
    margin: "0 auto",
    width: "fit-content",
    maxWidth: "calc(100% - 24px)",
    padding: "7px 14px",
    fontSize: 12.5,
    fontWeight: 600,
    color: "#1a1200",
    background: "rgba(255,204,0,0.95)",
    borderRadius: 14,
    whiteSpace: "normal",
    textAlign: "center",
    lineHeight: 1.3,
    boxSizing: "border-box",
    boxShadow: "0 4px 14px rgba(0,0,0,0.35)",
  } as React.CSSProperties,
  recordBtn: (recording: boolean): React.CSSProperties => ({
    position: "absolute",
    top: 18,
    left: 18,
    zIndex: 10,
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "10px 18px",
    fontSize: 14.5,
    fontWeight: 600,
    background: recording ? "rgba(255,68,68,0.92)" : "rgba(0,204,102,0.92)",
    color: "white",
    border: "none",
    borderRadius: 999,
    cursor: recording ? "default" : "pointer",
    backdropFilter: "blur(6px)",
    boxShadow: recording
      ? "0 0 16px rgba(255,68,68,0.5)"
      : "0 0 16px rgba(0,204,102,0.4)",
  }),
  recordDot: (recording: boolean): React.CSSProperties => ({
    width: 8,
    height: 8,
    borderRadius: recording ? 2 : "50%",
    background: "#fff",
  }),
  progressTrack: {
    position: "absolute",
    bottom: 0,
    left: 0,
    width: "100%",
    height: 4,
    background: "rgba(255,255,255,0.08)",
    zIndex: 10,
  } as React.CSSProperties,
  progressFill: {
    height: "100%",
    background: "linear-gradient(90deg, #00cc66, #00ffcc)",
    transition: "width 0.15s linear",
  } as React.CSSProperties,
  countdownOverlay: {
    position: "absolute",
    inset: 0,
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    background: "rgba(0,0,0,0.65)",
    backdropFilter: "blur(2px)",
    zIndex: 20,
  } as React.CSSProperties,
  countdownNumber: {
    fontSize: 130,
    fontWeight: 800,
    color: "#fff",
    textShadow: "0 0 30px rgba(0,255,204,0.6)",
  } as React.CSSProperties,
  cameraOffCard: {
    width: "100%",
    height: "490px",
    background: "#13131f",
    borderRadius: 20,
    border: "1px dashed rgba(255,255,255,0.12)",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  } as React.CSSProperties,
  cameraOffIcon: {
    fontSize: 40,
    opacity: 0.5,
    marginBottom: 6,
  } as React.CSSProperties,
  cameraOffText: {
    color: "#bbb",
    fontSize: 17,
    fontWeight: 600,
    margin: 0,
  } as React.CSSProperties,
  cameraOffSubtext: {
    color: "#666",
    fontSize: 13,
    margin: 0,
  } as React.CSSProperties,
  modalOverlay: {
    position: "fixed",
    inset: 0,
    background: "rgba(0,0,0,0.85)",
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    zIndex: 9999,
    backdropFilter: "blur(4px)",
  } as React.CSSProperties,
  modalCard: {
    background: "#16161f",
    padding: 32,
    borderRadius: 16,
    minWidth: 380,
    maxHeight: "90vh",
    overflowY: "auto",
    color: "#fff",
    border: "1px solid rgba(255,255,255,0.08)",
    boxShadow: "0 20px 60px rgba(0,0,0,0.6)",
  } as React.CSSProperties,
  modalTitle: {
    margin: "0 0 6px",
    fontSize: 19,
  } as React.CSSProperties,
  recordingPreview: {
    width: "100%",
    margin: "12px 0",
    overflow: "hidden",
    borderRadius: 8,
    background: "#000",
  } as React.CSSProperties,
  recordingPreviewMedia: {
    display: "block",
    width: "100%",
    maxHeight: 220,
    objectFit: "contain",
    background: "#000",
  } as React.CSSProperties,
  modalTip: {
    fontSize: 13,
    color: "#999",
    marginBottom: 16,
    lineHeight: 1.4,
  } as React.CSSProperties,
  modalInput: {
    width: "100%",
    padding: 12,
    marginBottom: 16,
    background: "#222230",
    border: "1px solid rgba(255,255,255,0.1)",
    borderRadius: 8,
    color: "#fff",
    fontSize: 15,
    boxSizing: "border-box",
  } as React.CSSProperties,
  gestureTypeRow: {
    display: "flex",
    gap: 8,
    marginBottom: 8,
  } as React.CSSProperties,
  batchOptions: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
    gap: 12,
    marginBottom: 10,
  } as React.CSSProperties,
  batchField: {
    display: "grid",
    gap: 6,
    color: "#d1d5db",
    fontSize: 12,
  } as React.CSSProperties,
  batchSelect: {
    padding: "9px 10px",
    border: "1px solid rgba(255,255,255,0.15)",
    borderRadius: 7,
    color: "#fff",
    background: "#222230",
    fontSize: 14,
  } as React.CSSProperties,
  gestureTypeBtn: {
    flex: 1,
    padding: "10px 8px",
    background: "#222230",
    border: "1px solid rgba(255,255,255,0.1)",
    borderRadius: 8,
    color: "#aaa",
    fontSize: 13,
    fontWeight: 600,
    cursor: "pointer",
  } as React.CSSProperties,
  gestureTypeBtnActive: {
    background: "#3a3aff22",
    border: "1px solid #6c6cff",
    color: "#fff",
  } as React.CSSProperties,
  modalActions: {
    display: "flex",
    flexWrap: "wrap",
    gap: 12,
  } as React.CSSProperties,
  modalSaveBtn: {
    flex: "1 1 100%",
    padding: "12px",
    background: "#00cc66",
    color: "white",
    border: "none",
    borderRadius: 8,
    fontSize: 15,
    fontWeight: 600,
    cursor: "pointer",
  } as React.CSSProperties,
  modalSaveBtnDisabled: {
    background: "#0a8a49",
    cursor: "not-allowed",
    opacity: 0.75,
  } as React.CSSProperties,
  modalCancelBtn: {
    flex: "1 1 130px",
    padding: "12px",
    background: "rgba(255,255,255,0.08)",
    color: "white",
    border: "1px solid rgba(255,255,255,0.1)",
    borderRadius: 8,
    fontSize: 15,
    cursor: "pointer",
  } as React.CSSProperties,
};
export default AdminSignRecorder;