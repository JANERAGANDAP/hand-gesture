import React from "react";

const FINGER_NAMES = ["Thumb", "Index", "Middle", "Ring", "Pinky"];

interface FingerStatusProps {
  left: boolean[];
  right: boolean[];
  leftDetected: boolean;
  rightDetected: boolean;
}

const FingerStatus: React.FC<FingerStatusProps> = ({
  left,
  right,
  leftDetected,
  rightDetected,
}) => (
  <div
    aria-label="Individual finger detection"
    style={{
      display: "grid",
      gap: 6,
      padding: "8px 10px",
      borderRadius: 10,
      background: "rgba(15, 23, 42, 0.82)",
      color: "#fff",
      fontSize: 11,
    }}
  >
    {[
      { name: "Left", fingers: left, detected: leftDetected },
      { name: "Right", fingers: right, detected: rightDetected },
    ].map(({ name, fingers, detected }) => (
      <div
        key={name}
        style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}
      >
        <span style={{ width: 34, color: "#cbd5e1" }}>{name}</span>
        {FINGER_NAMES.map((finger, index) => {
          const extended = detected && Boolean(fingers[index]);
          return (
            <span
              key={finger}
              aria-label={`${name} ${finger}: ${detected ? (extended ? "extended" : "bent") : "not detected"}`}
              title={`${finger}: ${detected ? (extended ? "extended" : "bent") : "hand not detected"}`}
              style={{
                padding: "3px 5px",
                borderRadius: 5,
                background: extended ? "#15803d" : "#475569",
                opacity: detected ? 1 : 0.6,
                whiteSpace: "nowrap",
              }}
            >
              {finger}
            </span>
          );
        })}
      </div>
    ))}
  </div>
);

export default FingerStatus;
