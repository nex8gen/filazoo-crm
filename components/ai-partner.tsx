"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type SyntheticEvent } from "react";
import { chatPartnerMediaDirectory, type ChatPartnerClip } from "@/lib/ai/chat-partner-media";
import type { AiPartnerState } from "@/lib/ai/partner-state";
import styles from "./ai-partner.module.css";

export type { AiPartnerState } from "@/lib/ai/partner-state";

const chatClips = {
  ready: "ready", listening: "listening", thinking: "thinking", searching: "thinking",
  responding: "responding", planning: "thinking", working: "thinking", reviewing: "clarifying",
  clarifying: "clarifying", complete: "ready", error: "error",
} as const satisfies Record<AiPartnerState, ChatPartnerClip>;

const agentPoses = {
  ready: "ready", listening: "listening", thinking: "thinking", searching: "working",
  responding: "ready", planning: "thinking", working: "working", reviewing: "listening",
  clarifying: "listening", complete: "answer", error: "thinking",
} as const satisfies Record<AiPartnerState, string>;

const motionQuery = "(prefers-reduced-motion: reduce)";
const greetingPauseMs = 15_000;
const fallbackDurationMs = 5_055;
const animationFiles = new Map<ChatPartnerClip, Promise<Blob>>();

function loadAnimation(clip: ChatPartnerClip) {
  const existing = animationFiles.get(clip);
  if (existing) return existing;

  const request = window.fetch(`${chatPartnerMediaDirectory}/${clip}-motion.webp`).then(response => {
    if (!response.ok) throw new Error("Could not load the Chat animation");
    return response.blob();
  }).catch(error => {
    animationFiles.delete(clip);
    throw error;
  });
  animationFiles.set(clip, request);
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

function ChatPoster({ clip }: { clip: ChatPartnerClip }) {
  const poster = clip === "greeting" ? "ready" : clip;
  return <span className={styles.chatPoster} style={{ backgroundImage: `url(${chatPartnerMediaDirectory}/${poster}-poster.webp)` }} />;
}

function ChatPlayback({ clip, repeatDelay }: { clip: ChatPartnerClip; repeatDelay: number | null }) {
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
  }, [phase, repeatDelay, showAnimatedImage]);

  useEffect(() => {
    if (!showingImage) return;
    let active = true;
    let src: string | undefined;
    void loadAnimation(clip).then(animation => {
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
  }, [clip, showingImage]);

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

  if (phase === "unavailable") return <ChatPoster clip={clip} />;
  if (phase === "resting") return <ChatPoster clip={repeatDelay === null ? clip : "ready"} />;
  if (showingImage) return <>
    <ChatPoster clip="ready" />
    {imageSrc ? (
      // eslint-disable-next-line @next/next/no-img-element -- Preserve the animated WebP frames.
      <img src={imageSrc} alt="" className={styles.chatMedia}
        data-playing={phase === "playing-image" || undefined}
        onLoad={() => setPhase("playing-image")} onError={() => setPhase("unavailable")} />
    ) : null}
  </>;

  return <>
    <ChatPoster clip="ready" />
    <video
      ref={pauseOnUnmount}
      className={styles.chatMedia}
      src={`${chatPartnerMediaDirectory}/${clip}.webm`}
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

function AnimatedChat({ clip, state }: { clip: ChatPartnerClip; state: AiPartnerState }) {
  const allowed = useSyncExternalStore(subscribeToMotion, motionAllowed, () => false);
  if (!allowed) return <ChatPoster clip={clip} />;
  const playOnce = state === "clarifying" || state === "error" || state === "complete";
  const repeatDelay = clip === "greeting" ? greetingPauseMs : playOnce ? null : 0;
  return <ChatPlayback clip={clip} repeatDelay={repeatDelay} />;
}

export function AiPartner({ role, state = "ready", compact = false, welcome = false, animate = false, animationKey, className }: {
  role: "chat" | "agent";
  state?: AiPartnerState;
  compact?: boolean;
  welcome?: boolean;
  animate?: boolean;
  animationKey?: string;
  className?: string;
}) {
  const chatClip = role === "chat" && !compact ? (welcome && state === "ready" ? "greeting" : chatClips[state]) : undefined;
  let visual;
  if (chatClip) {
    visual = animate ? <AnimatedChat key={`${chatClip}:${animationKey ?? ""}`} clip={chatClip} state={state} /> : <ChatPoster clip={chatClip} />;
  } else if (role === "agent" && !compact) {
    visual = <span key={state} className={styles.motion}>
      <span className={styles.pose} data-pose={agentPoses[state]} />
      {state === "ready" ? <span className={`${styles.pose} ${styles.blink}`} data-pose="blink" /> : null}
    </span>;
  }

  return <span aria-hidden="true" className={`${styles.partner} ${className ?? ""}`}
    data-ai-partner={role} data-state={compact ? "ready" : state} data-compact={compact || undefined}
    data-chat-clip={chatClip} data-chat-wide={Boolean(chatClip && welcome) || undefined}>
    {visual}
  </span>;
}
