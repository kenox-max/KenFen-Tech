import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, RefreshCw, RotateCcw, VideoOff } from 'lucide-react';
import { ParticipantPhotos } from '../types/platform.ts';

export interface CapturedKycPhotosPayload {
  frontPhotoDataUrl: string;
  leftEarPhotoDataUrl: string;
  rightEarPhotoDataUrl: string;
  profilePhotoDataUrl: string;
  capturedAt: string;
}

type PoseKey = 'front' | 'leftEar' | 'rightEar' | 'profile';

const POSE_STEPS: Array<{
  key: PoseKey;
  title: string;
  instruction: string;
}> = [
  {
    key: 'front',
    title: '1. Front Face',
    instruction: 'Stand in front of your camera and look straight ahead with your full face visible.',
  },
  {
    key: 'leftEar',
    title: '2. Left Ear',
    instruction: 'Turn your head gently to your right so your left ear is clearly visible to the camera.',
  },
  {
    key: 'rightEar',
    title: '3. Right Ear',
    instruction: 'Turn your head gently to your left so your right ear is clearly visible to the camera.',
  },
  {
    key: 'profile',
    title: '4. Profile Photo',
    instruction: 'Face the camera naturally in good lighting. This photo becomes your permanent profile picture.',
  },
];

interface CameraPoseCaptureProps {
  initialPhotos?: Partial<
    Pick<
      ParticipantPhotos,
      'frontPhotoDataUrl' | 'leftEarPhotoDataUrl' | 'rightEarPhotoDataUrl' | 'profilePhotoDataUrl' | 'capturedAt'
    >
  > | null;
  onSavePhotos: (payload: CapturedKycPhotosPayload) => void | Promise<void>;
  saving?: boolean;
  submitLabel?: string;
}

export function CameraPoseCapture({
  initialPhotos,
  onSavePhotos,
  saving = false,
  submitLabel = 'Save Profile & Verification Photos',
}: CameraPoseCaptureProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraState, setCameraState] = useState<'idle' | 'starting' | 'ready' | 'error'>('idle');
  const [cameraError, setCameraError] = useState('');
  const [activePose, setActivePose] = useState<PoseKey>('front');

  const [captures, setCaptures] = useState<Record<PoseKey, string>>({
    front: initialPhotos?.frontPhotoDataUrl || '',
    leftEar: initialPhotos?.leftEarPhotoDataUrl || '',
    rightEar: initialPhotos?.rightEarPhotoDataUrl || '',
    profile: initialPhotos?.profilePhotoDataUrl || '',
  });

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startCamera = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraState('error');
      setCameraError('Camera access is not supported by this browser.');
      return;
    }

    stopCamera();
    setCameraState('starting');
    setCameraError('');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraState('ready');
    } catch (err) {
      setCameraState('error');
      const msg =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Camera permission was blocked. Please allow camera access in your browser settings and tap Open Camera.'
          : 'Unable to access your device camera. Ensure another app is not using it, then tap Open Camera.';
      setCameraError(msg);
    }
  }, [stopCamera]);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const completedCount = Object.values(captures).filter(Boolean).length;
  const allCaptured = completedCount === 4;

  function captureCurrentPose() {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      setCameraError('Camera stream is still warming up. Please wait a second and try capturing again.');
      return;
    }

    const maxW = 400;
    const maxH = 300;
    const scale = Math.min(maxW / video.videoWidth, maxH / video.videoHeight, 1);
    const width = Math.max(160, Math.round(video.videoWidth * scale));
    const height = Math.max(120, Math.round(video.videoHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Mirror horizontally to match natural front-camera preview orientation
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
    const nextCaptures = { ...captures, [activePose]: dataUrl };
    setCaptures(nextCaptures);

    // Automatically advance to the next uncaptured pose
    const nextIncomplete = POSE_STEPS.find((step) => !nextCaptures[step.key]);
    if (nextIncomplete) {
      setActivePose(nextIncomplete.key);
    } else {
      stopCamera();
      setCameraState('idle');
    }
  }

  async function handleConfirmAll() {
    if (!allCaptured) return;
    await onSavePhotos({
      frontPhotoDataUrl: captures.front,
      leftEarPhotoDataUrl: captures.leftEar,
      rightEarPhotoDataUrl: captures.rightEar,
      profilePhotoDataUrl: captures.profile,
      capturedAt: new Date().toISOString(),
    });
  }

  const currentStep = POSE_STEPS.find((s) => s.key === activePose) ?? POSE_STEPS[0];

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
              Identity &amp; Profile Camera Check · {completedCount} of 4 poses captured
            </p>
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{currentStep.title}</h4>
            <p className="text-xs text-slate-600 dark:text-slate-400">{currentStep.instruction}</p>
          </div>
          {cameraState !== 'ready' && (
            <button
              type="button"
              disabled={cameraState === 'starting'}
              onClick={() => void startCamera()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>{cameraState === 'starting' ? 'Opening Camera...' : 'Open Camera'}</span>
            </button>
          )}
        </div>

        {/* Live Camera Viewfinder */}
        <div className="relative rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-900 aspect-[4/3] max-h-72 w-full flex items-center justify-center">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className={`w-full h-full object-cover scale-x-[-1] ${cameraState === 'ready' ? 'block' : 'hidden'}`}
          />
          {cameraState === 'ready' && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="w-40 h-52 rounded-[999px] border-2 border-dashed border-emerald-400/80" />
            </div>
          )}
          {cameraState !== 'ready' && (
            <div className="p-6 text-center space-y-2 max-w-sm">
              {cameraState === 'error' ? (
                <>
                  <VideoOff className="w-7 h-7 text-amber-400 mx-auto" />
                  <p className="text-xs text-slate-200">{cameraError}</p>
                  <button
                    type="button"
                    onClick={() => void startCamera()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-600 text-slate-100 hover:bg-slate-800"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry Camera</span>
                  </button>
                </>
              ) : (
                <>
                  <Camera className="w-7 h-7 text-slate-400 mx-auto" />
                  <p className="text-xs text-slate-300">
                    {allCaptured
                      ? 'All 4 angles captured. You can retake any angle below or save your verification photos.'
                      : 'Tap "Open Camera" to stand in front of your camera and capture your face, left ear, right ear, and profile photo.'}
                  </p>
                </>
              )}
            </div>
          )}
        </div>

        {cameraState === 'ready' && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-slate-600 dark:text-slate-400">
              Current angle: <strong className="text-slate-900 dark:text-slate-100">{currentStep.title}</strong>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  stopCamera();
                  setCameraState('idle');
                }}
                className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300"
              >
                Close Camera
              </button>
              <button
                type="button"
                onClick={captureCurrentPose}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Capture {currentStep.title.replace(/^\d+\.\s*/, '')}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 4 Captured Angles Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {POSE_STEPS.map((step) => {
          const img = captures[step.key];
          const isCurrent = activePose === step.key;
          return (
            <div
              key={step.key}
              className={`rounded-lg border p-2.5 space-y-2 bg-white dark:bg-slate-900 ${
                isCurrent
                  ? 'border-emerald-600 dark:border-emerald-500'
                  : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="aspect-[4/3] rounded overflow-hidden bg-slate-100 dark:bg-slate-950 flex items-center justify-center">
                {img ? (
                  <img
                    src={img}
                    alt={step.title}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="text-[11px] text-slate-400 text-center px-2">Not captured</span>
                )}
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-medium text-slate-800 dark:text-slate-200 truncate">
                  {step.title}
                </span>
                {img && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />}
              </div>
              <button
                type="button"
                onClick={() => {
                  setActivePose(step.key);
                  if (cameraState !== 'ready') {
                    void startCamera();
                  }
                }}
                className="w-full inline-flex items-center justify-center gap-1 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <RotateCcw className="w-3 h-3" />
                <span>{img ? 'Retake' : 'Capture'}</span>
              </button>
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-end">
        <button
          type="button"
          disabled={!allCaptured || saving}
          onClick={() => void handleConfirmAll()}
          className="px-5 py-2.5 text-sm font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 transition-colors"
        >
          {saving ? 'Saving Photos...' : submitLabel}
        </button>
      </div>
    </div>
  );
}
