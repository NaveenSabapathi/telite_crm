import { native, FrontCamera } from "../native/runtime";
import { Capacitor } from "@capacitor/core";
import { useEffect, useRef, useState } from "react";
import { Dialog } from "./shared";
import { imageData } from "../components/Signature";
export type Photo = { image: string; captured_at: string };
export function ImageAttachment({
  label,
  onChange,
  onBusyChange,
  capture,
}: {
  label: string;
  onChange: (photo: Photo | null) => void;
  onBusyChange?: (busy: boolean) => void;
  capture?: "environment";
}) {
  const [image, setImage] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [cameraDisclosure, setCameraDisclosure] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
      onBusyChange?.(false);
    },
    [],
  );
  return (
    <div className="attachment">
      {native && (
        <button
          type="button"
          disabled={busy}
          onClick={() => setCameraDisclosure(true)}
        >
          Take {label.toLowerCase()} photo
        </button>
      )}
      {cameraDisclosure && (
        <Dialog
          title="Photo capture permission"
          onClose={() => setCameraDisclosure(false)}
        >
          <p>
            Telite CRM uses your camera to capture this work attachment. The
            compressed photo will be uploaded to your company record when you
            submit the form. It is not saved to your gallery. You can decline
            and choose a file instead.
          </p>
          <button
            type="button"
            onClick={() =>
              void (async () => {
                setCameraDisclosure(false);
                const current = ++generation.current;
                setBusy(true);
                onBusyChange?.(true);
                setError("");
                onChange(null);
                try {
                  const { Camera } = await import("@capacitor/camera");
                  let permission = await Camera.checkPermissions();
                  if (permission.camera !== "granted")
                    permission = await Camera.requestPermissions({
                      permissions: ["camera"],
                    });
                  if (permission.camera !== "granted")
                    throw Error(
                      "Camera permission declined. Choose an attachment or retry in Android settings.",
                    );
                  const result = await Camera.takePhoto({
                    quality: 65,
                    targetWidth: 640,
                    targetHeight: 640,
                    saveToGallery: false,
                  });
                  const uri =
                    result.webPath ||
                    (result.uri ? Capacitor.convertFileSrc(result.uri) : "");
                  if (!uri)
                    throw Error("Camera returned no photo. Please retry.");
                  const blob = await (await fetch(uri)).blob();
                  const image = await imageData(
                    new File([blob], "attachment.jpg", { type: "image/jpeg" }),
                  );
                  if (generation.current === current) {
                    setImage(image);
                    onChange({ image, captured_at: new Date().toISOString() });
                  }
                } catch (e) {
                  if (generation.current === current)
                    setError((e as Error).message);
                } finally {
                  if (generation.current === current) {
                    setBusy(false);
                    onBusyChange?.(false);
                  }
                }
              })()
            }
          >
            Agree and take photo
          </button>
          <button type="button" onClick={() => setCameraDisclosure(false)}>
            Not now
          </button>
        </Dialog>
      )}

      <label className="field">
        <span>{label}</span>
        <input
          ref={input}
          type="file"
          accept="image/jpeg,image/png"
          capture={capture}
          disabled={busy}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            const current = ++generation.current;
            setError("");
            setImage("");
            onChange(null);
            if (!file) return;
            setBusy(true);
            onBusyChange?.(true);
            try {
              if (
                !["image/jpeg", "image/png"].includes(file.type) ||
                file.size > 12 * 1024 * 1024
              )
                throw Error("Choose a PNG or JPEG image up to 12 MB.");
              const image = await imageData(file);
              if (generation.current !== current) return;
              setImage(image);
              onChange({ image, captured_at: new Date().toISOString() });
            } catch (error) {
              if (generation.current === current)
                setError((error as Error).message);
            } finally {
              if (generation.current === current) {
                setBusy(false);
                onBusyChange?.(false);
              }
            }
          }}
        />
      </label>
      {busy && <p role="status">Compressing image…</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {image && (
        <>
          <img
            className="attachment-thumbnail"
            src={"data:image/jpeg;base64," + image}
            alt={label + " preview"}
          />
          <button
            type="button"
            className="ghost"
            onClick={() => {
              generation.current++;
              setImage("");
              onChange(null);
              if (input.current) input.current.value = "";
            }}
          >
            Remove {label.toLowerCase()}
          </button>
        </>
      )}
    </div>
  );
}
export function useSelfie() {
  const [open, setOpen] = useState(false),
    [phase, setPhase] = useState<"disclosure" | "camera" | "preview">(
      "disclosure",
    ),
    [photo, setPhoto] = useState<Photo | null>(null),
    [error, setError] = useState("");
  const [starting, setStarting] = useState(false),
    [ready, setReady] = useState(false);
  const nativeCapture = useRef(false);
  const stream = useRef<MediaStream | null>(null),
    video = useRef<HTMLVideoElement>(null),
    pending = useRef<{
      resolve: (p: Photo) => void;
      reject: (e: Error) => void;
    } | null>(null),
    generation = useRef(0);
  function stop() {
    generation.current++;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setReady(false);
  }
  function cancel() {
    stop();
    setStarting(false);
    setOpen(false);
    pending.current?.reject(
      new Error("Selfie capture cancelled. Attendance was not changed."),
    );
    pending.current = null;
  }
  useEffect(() => {
    const hide = () => {
      if (document.hidden && pending.current && !nativeCapture.current)
        cancel();
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      stream.current?.getTracks().forEach((t) => t.stop());
      generation.current++;
      pending.current?.reject(Error("Selfie capture closed."));
      pending.current = null;
    };
  }, []);
  useEffect(() => {
    if (phase === "camera" && video.current && stream.current) {
      video.current.srcObject = stream.current;
      void video.current
        .play()
        .catch(() => setError("Tap the video to start the camera preview."));
    }
  }, [phase, starting]);
  function capture() {
    if (pending.current)
      return Promise.reject(Error("A capture is already in progress."));
    setStarting(false);
    setPhase("disclosure");
    setError("");
    setPhoto(null);
    setOpen(true);
    return new Promise<Photo>((resolve, reject) => {
      pending.current = { resolve, reject };
    });
  }
  async function start() {
    setStarting(true);
    setError("");
    setReady(false);
    const token = ++generation.current;
    try {
      if (native && Capacitor.isPluginAvailable("FrontCamera")) {
        nativeCapture.current = true;
        let result;
        try {
          result = await FrontCamera.capture();
        } finally {
          nativeCapture.current = false;
        }
        if (token !== generation.current) return;
        setPhoto({
          image: result.image,
          captured_at: new Date().toISOString(),
        });
        setPhase("preview");
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia)
        throw Error(
          "Camera access requires HTTPS and a supported browser. Contact your supervisor if unavailable.",
        );
      const media = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "user" },
          width: { ideal: 640 },
          height: { ideal: 640 },
        },
        audio: false,
      });
      if (token !== generation.current) {
        media.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = media;
      setPhase("camera");
    } catch (e) {
      setError(
        (e as Error).name === "NotAllowedError"
          ? "Camera permission was denied. Enable it in your browser settings, then retry."
          : (e as Error).message,
      );
    } finally {
      if (token === generation.current) setStarting(false);
    }
  }
  function snap() {
    try {
      const v = video.current;
      if (!v?.videoWidth) throw Error("Wait for the camera preview.");
      const canvas = document.createElement("canvas"),
        ratio = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
      canvas.width = Math.round(v.videoWidth * ratio);
      canvas.height = Math.round(v.videoHeight * ratio);
      canvas.getContext("2d")!.drawImage(v, 0, 0, canvas.width, canvas.height);
      let image = "";
      for (const quality of [0.7, 0.5, 0.3]) {
        image = canvas.toDataURL("image/jpeg", quality).split(",")[1];
        if (image.length <= 55000) break;
      }
      if (image.length > 55000)
        throw Error(
          "Image is too detailed. Retake against a plain background.",
        );
      setPhoto({ image, captured_at: new Date().toISOString() });
      stop();
      setPhase("preview");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const modal = open ? (
    <Dialog title="Attendance selfie" onClose={cancel}>
      {phase === "disclosure" ? (
        <>
          <p>
            Telite CRM uses your front camera to capture a selfie for this
            attendance action. The photo and timestamp are stored with your
            company attendance record and can be reviewed by your company
            administrator.
          </p>
          <p>
            The camera stops after capture. You can decline and contact your
            supervisor for an attendance exception.
          </p>
          <button
            type="button"
            disabled={starting}
            onClick={() => void start()}
          >
            {starting ? "Opening camera…" : "Agree and open front camera"}
          </button>
        </>
      ) : phase === "camera" ? (
        <>
          <video
            ref={video}
            autoPlay
            muted
            playsInline
            className="selfie-video"
            aria-label="Front camera preview"
            onLoadedData={() => setReady(true)}
            onClick={() => void video.current?.play()}
          />
          <button type="button" disabled={!ready} onClick={snap}>
            Capture selfie
          </button>
        </>
      ) : (
        <>
          <img
            className="selfie-preview"
            src={"data:image/jpeg;base64," + photo?.image}
            alt="Attendance selfie preview"
          />
          <p>{photo && new Date(photo.captured_at).toLocaleString()}</p>
          <div className="actions">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                pending.current?.resolve(photo!);
                pending.current = null;
              }}
            >
              Use this selfie
            </button>
            <button
              type="button"
              className="secondary"
              disabled={starting}
              onClick={() => void start()}
            >
              Retake selfie
            </button>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button type="button" className="ghost" onClick={cancel}>
        Cancel attendance action
      </button>
    </Dialog>
  ) : null;
  return { capture, modal };
}
