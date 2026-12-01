import { useCallback, useEffect, useRef, useState } from "react";

const CAMERA_DEVICE_STORAGE_KEY = "selected-camera-device-id";

export interface CameraDeviceOption {
  deviceId: string;
  label: string;
}

function readSavedCameraDeviceId(): string {
  try {
    return localStorage.getItem(CAMERA_DEVICE_STORAGE_KEY) ?? "";
  } catch (error) {
    console.warn("Could not read the selected camera preference:", error);
    return "";
  }
}

export function useCameraDevices() {
  const [devices, setDevices] = useState<CameraDeviceOption[]>([]);
  const [selectedDeviceId, setSelectedDeviceIdState] = useState(
    readSavedCameraDeviceId,
  );
  const [deviceError, setDeviceError] = useState("");
  const isMountedRef = useRef(false);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) {
      if (isMountedRef.current) {
        setDeviceError(
          "Camera device selection is not supported by this browser.",
        );
      }
      return;
    }
    try {
      const inputs = await navigator.mediaDevices.enumerateDevices();
      if (!isMountedRef.current) return;
      setDevices(
        inputs
          .filter((device) => device.kind === "videoinput")
          .map((device) => ({
            deviceId: device.deviceId,
            label: device.label,
          })),
      );
      setDeviceError("");
    } catch (error) {
      console.error("Could not list available cameras:", error);
      if (isMountedRef.current) {
        setDeviceError(
          "Could not list available cameras. Check browser permissions.",
        );
      }
    }
  }, []);

  const setSelectedDeviceId = useCallback((deviceId: string) => {
    setSelectedDeviceIdState(deviceId);
    try {
      if (deviceId) {
        localStorage.setItem(CAMERA_DEVICE_STORAGE_KEY, deviceId);
      } else {
        localStorage.removeItem(CAMERA_DEVICE_STORAGE_KEY);
      }
    } catch (error) {
      console.warn("Could not save the selected camera preference:", error);
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    const refreshTimer = window.setTimeout(() => {
      void refreshDevices();
    }, 0);
    navigator.mediaDevices?.addEventListener?.("devicechange", refreshDevices);
    return () => {
      window.clearTimeout(refreshTimer);
      isMountedRef.current = false;
      navigator.mediaDevices?.removeEventListener?.(
        "devicechange",
        refreshDevices,
      );
    };
  }, [refreshDevices]);

  return {
    devices,
    selectedDeviceId,
    setSelectedDeviceId,
    deviceError,
    refreshDevices,
  };
}
