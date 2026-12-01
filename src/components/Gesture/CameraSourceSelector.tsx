import type { CameraDeviceOption } from "../../hooks/useCameraDevices";

interface CameraSourceSelectorProps {
  devices: CameraDeviceOption[];
  selectedDeviceId: string;
  onChange: (deviceId: string) => void;
  onRefresh: () => void;
  disabled?: boolean;
  error?: string;
}

export default function CameraSourceSelector({
  devices,
  selectedDeviceId,
  onChange,
  onRefresh,
  disabled = false,
  error,
}: CameraSourceSelectorProps) {
  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 8,
      }}
    >
      <label
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          color: "var(--pearl-text-muted, #6b7280)",
          fontSize: 13,
        }}
      >
        Camera source
        <select
          aria-label="Camera source"
          value={selectedDeviceId}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          style={{
            maxWidth: "min(260px, 60vw)",
            padding: "7px 9px",
            border: "1px solid var(--pearl-border, #d1d5db)",
            borderRadius: 8,
            background: "var(--pearl-surface, #fff)",
            color: "var(--pearl-text, #1f2937)",
          }}
        >
          <option value="">System default camera</option>
          {selectedDeviceId &&
            !devices.some((device) => device.deviceId === selectedDeviceId) && (
              <option value={selectedDeviceId}>Previously selected camera (not found)</option>
            )}
          {devices.map((device, index) => (
            <option key={device.deviceId || `camera-${index}`} value={device.deviceId}>
              {device.label || `Camera ${index + 1}`}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        onClick={onRefresh}
        disabled={disabled}
        style={{
          padding: "7px 9px",
          border: "1px solid var(--pearl-border, #d1d5db)",
          borderRadius: 8,
          background: "var(--pearl-surface, #fff)",
          color: "var(--pearl-text, #1f2937)",
          cursor: disabled ? "not-allowed" : "pointer",
          fontSize: 12,
        }}
      >
        Refresh cameras
      </button>
      {error && (
        <span role="alert" style={{ flexBasis: "100%", color: "#b42318", fontSize: 12 }}>
          {error}
        </span>
      )}
    </div>
  );
}
