"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, RefreshCw, Square, Video, X } from "lucide-react";
import { MAX_VIDEO_CLIP_SECONDS } from "@/lib/brecken/media-policy";

const videoFormats = ["video/mp4", "video/webm;codecs=vp8,opus", "video/webm"];
const cameraErrors: Record<string, string> = {
  NotAllowedError: "Camera or microphone access was denied. Allow it in your browser or choose a file.",
  NotFoundError: "No camera or microphone was found. You can still choose a file.",
  NotReadableError: "The camera or microphone is busy. Close any other app using it and try again.",
};
const RECORDING_LIMIT_MS = MAX_VIDEO_CLIP_SECONDS * 1000;

export function BreckenCapture({ mode, onClose, onFile }: {
  mode: "photo" | "video";
  onClose: () => void;
  onFile: (file: File) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const preview = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const recordingTimer = useRef<number | null>(null);
  const [ready, setReady] = useState(false);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState("");
  const [facing, setFacing] = useState<"environment" | "user">("environment");

  useEffect(() => {
    dialog.current?.showModal();
    let mounted = true;
    async function startCamera() {
      stream.current?.getTracks().forEach((track) => track.stop());
      stream.current = null;
      setReady(false);
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera capture is unavailable in this browser. Choose a file instead.");
        const acquired = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facing } },
          audio: mode === "video"
        });
        if (!mounted) {
          acquired.getTracks().forEach((track) => track.stop());
          return;
        }
        stream.current = acquired;
        if (preview.current) preview.current.srcObject = acquired;

      } catch (cause) {
        if (mounted) setError(cause instanceof Error ? cameraErrors[cause.name] || cause.message : "Camera could not start.");
      }
    }
    void startCamera();
    return () => {
      mounted = false;
      if (recordingTimer.current !== null) window.clearTimeout(recordingTimer.current);
      if (recorder.current) {
        recorder.current.onstop = null;
        recorder.current.onerror = null;
        if (recorder.current.state !== "inactive") recorder.current.stop();
      }
      stream.current?.getTracks().forEach((track) => track.stop());
    };
  }, [mode, facing]);

  function switchCamera() {
    if (recording) return;
    setFacing((current) => (current === "environment" ? "user" : "environment"));
  }

  function takePhoto() {
    const video = preview.current;
    if (!video?.videoWidth || !video.videoHeight) {
      setError("The camera preview is not ready. Reopen the camera and try again.");
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) {
      setError("The camera image could not be captured. Choose a file instead.");
      return;
    }
    context.drawImage(video, 0, 0);
    canvas.toBlob((blob) => {
      if (!dialog.current?.open) return;
      if (blob) onFile(new File([blob], "brecken-photo.jpg", { type: blob.type }));
      else setError("The camera image could not be saved. Try again.");
    }, "image/jpeg", 0.92);
  }

  function recordOrStop() {
    if (recorder.current?.state === "recording") {
      recorder.current.stop();
      return;
    }
    if (!stream.current) return;
    const mimeType = typeof MediaRecorder !== "undefined" && videoFormats.find((format) => MediaRecorder.isTypeSupported(format));
    if (!mimeType) {
      setError("This browser cannot record a supported video. Record with your device and choose the file.");
      return;
    }
    try {
      const chunks: Blob[] = [];
      const capture = new MediaRecorder(stream.current, { mimeType, videoBitsPerSecond: 2_500_000 });
      recorder.current = capture;
      capture.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      capture.onerror = () => setError("Video recording was interrupted. Try again or choose a file.");
      capture.onstop = () => {
        if (recordingTimer.current !== null) window.clearTimeout(recordingTimer.current);
        setRecording(false);
        const type = capture.mimeType.split(";")[0];
        if (chunks.length) onFile(new File(chunks, type === "video/mp4" ? "brecken-video.mp4" : "brecken-video.webm", { type }));
        else setError("No video was captured. Try recording again.");
      };
      capture.start();
      setRecording(true);
      recordingTimer.current = window.setTimeout(() => {
        if (capture.state === "recording") capture.stop();
      }, RECORDING_LIMIT_MS);
    } catch {
      setError("Video recording could not start. Try again or choose a file.");
    }
  }

  return <dialog ref={dialog} className="bk-capture" aria-labelledby="bk-capture-title" onCancel={onClose}>
    <header><h3 id="bk-capture-title">{mode === "photo" ? "Take Photo" : "Record Video"}</h3><button type="button" onClick={onClose} aria-label="Close camera"><X /></button></header>
    <video ref={preview} autoPlay playsInline muted onLoadedMetadata={() => setReady(true)} aria-label="Live camera preview" />
    {error ? <p role="alert">{error}</p> : <p role="status">{!ready ? "Waiting for camera permission…" : recording ? `Recording · up to ${MAX_VIDEO_CLIP_SECONDS} seconds` : mode === "video" ? `Record up to ${MAX_VIDEO_CLIP_SECONDS} seconds.` : "Position the dog in the camera frame."}</p>}
    <footer>
      <button type="button" onClick={switchCamera} disabled={recording || !ready} aria-label="Switch camera"><RefreshCw /> Switch</button>
      <button type="button" onClick={onClose}>Cancel</button>
      <button type="button" disabled={!ready || Boolean(error)} onClick={mode === "photo" ? takePhoto : recordOrStop}>
        {mode === "photo" ? <><Camera /> Capture photo</> : recording ? <><Square /> Stop recording</> : <><Video /> Start recording</>}
      </button>
    </footer>
  </dialog>;
}
