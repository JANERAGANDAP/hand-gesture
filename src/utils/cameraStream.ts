export async function requestCameraStream(deviceId: string): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Camera access is not supported by this browser.");
  }
  const constraints: MediaTrackConstraints = {
    width: { ideal: 640 },
    height: { ideal: 480 },
  };
  if (deviceId) constraints.deviceId = { exact: deviceId };

  return navigator.mediaDevices.getUserMedia({
    video: constraints,
    audio: false,
  });
}

export async function openCameraStream(
  video: HTMLVideoElement,
  deviceId: string,
): Promise<MediaStream> {
  const stream = await requestCameraStream(deviceId);
  try {
    video.srcObject = stream;
    await video.play();
    return stream;
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
    throw error;
  }
}

export function closeCameraStream(
  video: HTMLVideoElement,
  stream: MediaStream | null,
): void {
  video.pause();
  stream?.getTracks().forEach((track) => track.stop());
  video.srcObject = null;
}
