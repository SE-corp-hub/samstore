"use client";

// The camera inside the app (2026-12-25): "kunan ng litrato" opens it, "kuha" (or the green button) takes the photo.
// The photo stays on this tablet until the write-off is saved, the same as one chosen by tapping.

import { useEffect, useRef, useState } from "react";
import { photoToJpeg } from "../../lib/photo";
import { useVoiceRecorder } from "../../lib/use-voice-recorder";
import { hearWords } from "./VoiceYes";

const TAKE = /^(kuha|kuhanan|kunan|kunin|take|shot|picture|capture|snap|ok kuha|sige kuha|take photo|take picture)( na| mo| mo na| po| na po)*$/;
export const saysTake = (heard: string) => TAKE.test(heard.toLowerCase().replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim());

export default function VoiceCamera({ locationId, onPhoto, onClose }: { locationId: string; onPhoto: (jpeg: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [busy, setBusy] = useState(false);
  const over = useRef(false);
  const tries = useRef(0);

  const take = async () => {
    const v = video.current;
    if (!v || !v.videoWidth || over.current) return;
    setBusy(true);
    try {
      const c = document.createElement("canvas");
      c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext("2d")!.drawImage(v, 0, 0);
      const blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("The photo did not work. Try again."))), "image/jpeg", 0.9));
      const jpeg = await photoToJpeg(new File([blob], "photo.jpg", { type: "image/jpeg" }));
      over.current = true;
      onPhoto(jpeg);
    } catch (e) { setError(e instanceof Error ? e.message : "The photo did not work. Try again."); setBusy(false); }
  };
  const takeRef = useRef(take);
  takeRef.current = take;

  const rec = useVoiceRecorder({
    short: true,
    onClip: (clip) => { void hearWords(clip, locationId, "photo").then(({ heard }) => { if (over.current) return; if (heard && saysTake(heard)) void takeRef.current(); else if (tries.current++ < 3) void recRef.current.start(); }); },
    onProblem: () => { /* the button still takes it */ },
  });
  const recRef = useRef(rec);
  recRef.current = rec;

  useEffect(() => {
    over.current = false;
    let stream: MediaStream | null = null;
    let gone = false;
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } } });
        if (gone) { stream.getTracks().forEach((t) => t.stop()); return; }
        const v = video.current;
        if (v) { v.srcObject = stream; await v.play().catch(() => undefined); }
        setLive(true);
        void recRef.current.start();
      } catch { if (!gone) setError("The camera did not open. Allow the camera in Chrome, or use Choose file on the form."); }
    })();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => { gone = true; over.current = true; stream?.getTracks().forEach((t) => t.stop()); window.removeEventListener("keydown", onKey); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="vk vk-overlay">
      <div className="vk-card vk-narrow" role="dialog" aria-modal="true" aria-labelledby="vk-cam">
        <div className="vk-head"><h2 id="vk-cam">Take the photo</h2><span className="vk-tag">Say “kuha”, or tap the green button</span></div>
        <div className="vk-body">
          {error && <p className="vk-p" role="alert">{error}</p>}
          <video ref={video} className="vk-camera" playsInline muted aria-label="What the camera sees" hidden={!!error && !live}></video>
          {rec.phase === "listening" && <p className="vk-note" role="status">Listening for “kuha”…</p>}
        </div>
        <div className="vk-foot"><div className="vk-btns">
          <button type="button" className="vk-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="vk-btn vk-main" disabled={!live || busy} onClick={() => void take()}>{busy ? "Please wait…" : "Take photo"}</button>
        </div></div>
      </div>
    </div>
  );
}
