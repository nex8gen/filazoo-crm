"use client";

import { useEffect, useRef, useState, type ComponentPropsWithoutRef } from "react";
import { cn } from "cn";
import { useLanguage } from "@/components/language-provider";
import "./agent-icon.css";

type AgentMascotProps = ComponentPropsWithoutRef<"span"> & {
  liveSize?: number;
  standalone?: boolean;
};

const heartDuration = 2000;

function clampLook(offset: number, size: number) {
  return Math.max(-1, Math.min(1, offset / Math.max(size * 2.5, 112)));
}

export function AgentMascot({ className, liveSize, standalone, onPointerDown, ...props }: AgentMascotProps) {
  const { language } = useLanguage();
  const live = liveSize !== undefined;
  const petButton = live && Boolean(standalone);
  const petLabel = language === "zh-CN" ? "摸摸机器人" : "Pet the robot";
  const mascot = useRef<HTMLSpanElement>(null);
  const rig = useRef<HTMLSpanElement>(null);
  const heartTimer = useRef<number>(undefined);
  const [loved, setLoved] = useState(false);

  useEffect(() => {
    const element = mascot.current;
    const head = rig.current;
    if (!live || !element || !head) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const preference = document.documentElement;
    let frame = 0;
    let pointer: PointerEvent | undefined;

    const resetLook = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      head.style.removeProperty("transform");
    };

    const followPointer = (event: PointerEvent) => {
      if (event.pointerType === "touch" || reducedMotion.matches || preference.dataset.reduceMotion === "true") return;
      pointer = event;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!pointer) return;
        const { left, top, width, height } = element.getBoundingClientRect();
        if (!width || !height) return;
        const x = clampLook(pointer.clientX - left - width / 2, width);
        const y = clampLook(pointer.clientY - top - height / 2, height);
        head.style.transform = `rotateZ(${-x * 8}deg) rotateY(${x * 38}deg) rotateX(${-y * 23}deg)`;
      });
    };

    const leaveWindow = (event: PointerEvent) => {
      if (!event.relatedTarget) resetLook();
    };

    const motionObserver = new MutationObserver(resetLook);
    motionObserver.observe(preference, { attributeFilter: ["data-reduce-motion"] });
    reducedMotion.addEventListener("change", resetLook);
    window.addEventListener("pointermove", followPointer, { passive: true });
    window.addEventListener("pointerout", leaveWindow, { passive: true });
    window.addEventListener("blur", resetLook);
    return () => {
      motionObserver.disconnect();
      reducedMotion.removeEventListener("change", resetLook);
      window.removeEventListener("pointermove", followPointer);
      window.removeEventListener("pointerout", leaveWindow);
      window.removeEventListener("blur", resetLook);
      resetLook();
    };
  }, [live, petButton]);

  useEffect(() => () => window.clearTimeout(heartTimer.current), []);

  function showHearts() {
    setLoved(true);
    window.clearTimeout(heartTimer.current);
    heartTimer.current = window.setTimeout(() => setLoved(false), heartDuration);
  }

  const Shell = petButton ? "button" : "span";
  return (
    <span
      {...props}
      ref={mascot}
      aria-hidden={petButton ? undefined : true}
      className={cn("agent-mascot inline-grid size-4 shrink-0 place-items-center align-middle", className)}
      data-live={live || undefined}
      data-loved={(live && loved) || undefined}
      onPointerDown={event => {
        onPointerDown?.(event);
        if (live && event.button === 0 && !event.defaultPrevented) showHearts();
      }}
    >
      <Shell
        type={petButton ? "button" : undefined}
        aria-label={petButton ? petLabel : undefined}
        className="agent-robot"
        style={{ height: liveSize }}
        onClick={petButton ? event => { if (event.detail === 0) showHearts(); } : undefined}
      >
        <span aria-hidden="true" className="agent-robot-scene">
          <span className="agent-robot-visor" />
          <span className="agent-robot-rig" ref={rig}>
            <span className="agent-robot-ear agent-robot-ear-left" />
            <span className="agent-robot-ear agent-robot-ear-right" />
            <span className="agent-robot-face">
              <span className="agent-robot-eye" />
              <span className="agent-robot-eye" />
              <span className="agent-robot-heart">♡</span>
              <span className="agent-robot-heart">♡</span>
            </span>
          </span>
        </span>
      </Shell>
    </span>
  );
}
