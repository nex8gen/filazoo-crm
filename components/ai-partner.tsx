"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type SyntheticEvent } from "react";
import { agentPartnerMediaDirectory, chatPartnerMediaDirectory, type AgentPartnerClip, type ChatPartnerClip } from "@/lib/ai/chat-partner-media";
import type { AiPartnerState } from "@/lib/ai/partner-state";
import styles from "./ai-partner.module.css";

export type { AiPartnerState } from "@/lib/ai/partner-state";

const chatClips = {
  ready: "ready", listening: "listening", thinking: "thinking", searching: "thinking",
  responding: "responding", planning: "thinking", working: "thinking", reviewing: "clarifying",
  clarifying: "clarifying", complete: "ready", error: "error",
} as const satisfies Record<AiPartnerState, ChatPartnerClip>;

const agentClips = {
  ready: "ready", listening: "ready", thinking: "thinking", searching: "thinking",
  responding: "responding", planning: "thinking", working: "working", reviewing: "review",
  clarifying: "review", complete: "complete", error: "thinking",
} as const satisfies Record<AiPartnerState, AgentPartnerClip>;

const motionQuery = "(prefers-reduced-motion: reduce)";
const greetingPauseMs = 15_000;
const animationFiles = new Map<string, Promise<Blob>>();

function loadAnimation(path: string) {
  const existing = animationFiles.get(path);
  if (existing) return existing;

  const request = window.fetch(`${path}-motion.webp`).then(response => {
    if (!response.ok) throw new Error("Could not load the character animation");
    return response.blob();
  }).catch(error => {
    animationFiles.delete(path);
    throw error;
  });
  animationFiles.set(path, request);
  return request;
}

function motionAllowed() {
  return !document.hidden && !window.matchMedia(motionQuery).matches && document.documentElement.dataset.reduceMotion !== "true";
}

function subscribeToMotion(notify: () => void) {
  const motion = window.matchMedia(motionQuery);
  motion.addEventListener("change", notify);
  document.addEventListener("visibilitychange", notify);
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, { attributeFilter: ["data-reduce-motion"] });
  return () => {
    motion.removeEventListener("change", notify);
    document.removeEventListener("visibilitychange", notify);
    observer.disconnect();
  };
}

function hasTransparentCorner(video: HTMLVideoElement) {
  const sample = document.createElement("canvas");
  sample.width = 1;
  sample.height = 1;
  const context = sample.getContext("2d");
  if (!context) return false;
  try {
    context.drawImage(video, 0, 0, 1, 1, 0, 0, 1, 1);
    return context.getImageData(0, 0, 1, 1).data[3] <= 8;
  } catch {
    return false;
  }
}

function pauseOnUnmount(video: HTMLVideoElement | null) {
  if (video) return () => video.pause();
}

function PartnerPoster({ path }: { path: string }) {
  return <span className={styles.poster} style={{ backgroundImage: `url(${path}-poster.webp)` }} />;
}

type PartnerPlaybackProps = {
  path: string;
  posterPath: string;
  loadingPosterPath: string;
  repeatDelay: number | null;
  fallbackDurationMs: number;
};

function PartnerPlayback({ path, posterPath, loadingPosterPath, repeatDelay, fallbackDurationMs }: PartnerPlaybackProps) {
  const attempted = useRef(false);
  const prefersImage = useRef(false);
  const [phase, setPhase] = useState<"loading-video" | "playing-video" | "loading-image" | "playing-image" | "resting" | "unavailable">("loading-video");
  const [imageSrc, setImageSrc] = useState<string>();
  const showingImage = phase === "loading-image" || phase === "playing-image";
  const showAnimatedImage = useCallback(() => {
    prefersImage.current = true;
    setPhase("loading-image");
  }, []);

  useEffect(() => {
    let timer: number;
    if (phase === "loading-video") {
      timer = window.setTimeout(showAnimatedImage, 2500);
    } else if (phase === "playing-image") {
      timer = window.setTimeout(() => setPhase("resting"), fallbackDurationMs);
    } else if (phase === "resting" && repeatDelay !== null) {
      timer = window.setTimeout(() => {
        attempted.current = false;
        setImageSrc(undefined);
        setPhase(prefersImage.current ? "loading-image" : "loading-video");
      }, repeatDelay);
    } else {
      return;
    }
    return () => window.clearTimeout(timer);
  }, [phase, repeatDelay, fallbackDurationMs, showAnimatedImage]);

  useEffect(() => {
    if (!showingImage) return;
    let active = true;
    let src: string | undefined;
    void loadAnimation(path).then(animation => {
      if (!active) return;
      // A new URL restarts the single-play image without another download.
      src = window.URL.createObjectURL(animation);
      setImageSrc(src);
    }).catch(() => {
      if (active) setPhase("unavailable");
    });

    return () => {
      active = false;
      if (src) window.URL.revokeObjectURL(src);
    };
  }, [path, showingImage]);

  function start({ currentTarget: video }: SyntheticEvent<HTMLVideoElement>) {
    if (attempted.current) return;
    attempted.current = true;
    if (!hasTransparentCorner(video)) {
      showAnimatedImage();
      return;
    }
    void video.play().catch(() => {
      if (video.isConnected) showAnimatedImage();
    });
  }

  if (phase === "unavailable" || phase === "resting") return <PartnerPoster path={posterPath} />;
  if (showingImage) return <>
    <PartnerPoster path={loadingPosterPath} />
    {imageSrc ? (
      // eslint-disable-next-line @next/next/no-img-element -- Preserve the animated WebP frames.
      <img src={imageSrc} alt="" className={styles.media}
        data-playing={phase === "playing-image" || undefined}
        onLoad={() => setPhase("playing-image")} onError={() => setPhase("unavailable")} />
    ) : null}
  </>;

  return <>
    <PartnerPoster path={loadingPosterPath} />
    <video
      ref={pauseOnUnmount}
      className={styles.media}
      src={`${path}.webm`}
      aria-hidden="true"
      muted
      playsInline
      preload="auto"
      loop={repeatDelay === 0}
      disablePictureInPicture
      tabIndex={-1}
      data-playing={phase === "playing-video" || undefined}
      onCanPlay={start}
      onPlaying={() => setPhase("playing-video")}
      onEnded={() => setPhase("resting")}
      onError={showAnimatedImage}
    />
  </>;
}

function AnimatedPartner(props: PartnerPlaybackProps) {
  const allowed = useSyncExternalStore(subscribeToMotion, motionAllowed, () => false);
  return allowed ? <PartnerPlayback {...props} /> : <PartnerPoster path={props.posterPath} />;
}

export function AiPartner({ role, state = "ready", compact = false, welcome = false, wide = welcome, animate = false, animationKey, className }: {
  role: "chat" | "agent";
  state?: AiPartnerState;
  compact?: boolean;
  welcome?: boolean;
  wide?: boolean;
  animate?: boolean;
  animationKey?: string;
  className?: string;
}) {
  const clip = compact ? undefined : welcome && state === "ready" ? "greeting" : role === "chat" ? chatClips[state] : agentClips[state];
  let visual;
  if (clip) {
    const directory = role === "chat" ? chatPartnerMediaDirectory : agentPartnerMediaDirectory;
    const path = `${directory}/${clip}`;
    const readyPath = `${directory}/ready`;
    const posterPath = clip === "greeting" ? readyPath : path;
    const loadingPosterPath = role === "agent" ? posterPath : readyPath;
    const playOnce = clip === "review" || state === "clarifying" || state === "error" || state === "complete";
    const repeatDelay = clip === "greeting" ? greetingPauseMs : playOnce ? null : 0;
    const fallbackDurationMs = role === "chat" ? 5_055 : clip === "review" ? 3_833 : 5_083;
    visual = animate && (role === "chat" || state !== "error")
      ? <AnimatedPartner key={`${path}:${animationKey ?? ""}`} path={path} posterPath={posterPath} loadingPosterPath={loadingPosterPath} repeatDelay={repeatDelay} fallbackDurationMs={fallbackDurationMs} />
      : <PartnerPoster path={posterPath} />;
  }

  return <span aria-hidden="true" className={`${styles.partner} ${className ?? ""}`}
    data-ai-partner={role} data-state={compact ? "ready" : state} data-compact={compact || undefined}
    data-chat-clip={role === "chat" ? clip : undefined} data-agent-clip={role === "agent" ? clip : undefined}
    data-partner-wide={Boolean(clip && wide) || undefined}>
    {visual}
  </span>;
}
