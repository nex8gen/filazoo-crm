"use client";

import dynamic from "next/dynamic";
import { useSyncExternalStore } from "react";
import { usePreferences } from "@/components/preferences-provider";

const GrainGradient = dynamic(() => import("@paper-design/shaders-react").then(module => module.GrainGradient), { ssr: false });
const animationQuery = "(min-width: 1024px) and (prefers-reduced-motion: no-preference)";
const palettes = {
  brand: {
    base: "#0A2D53",
    colors: ["#B9D8F2", "#4C8BC4", "#164B7B", "#3974AB"],
    background: "bg-[#0A2D53] bg-[radial-gradient(ellipse_at_90%_80%,#4c8bc4,transparent_65%),radial-gradient(ellipse_at_10%_50%,#164b7b,transparent_50%)]",
    glaze: "bg-gradient-to-b from-[#061b34]/70 via-[#0A2D53]/20 to-[#061b34]/65",
  },
  light: {
    base: "#d5e5fa",
    colors: ["#eef8ff", "#9cc8f3", "#b3c2ed", "#d5edff"],
    background: "bg-[#d5e5fa] bg-[radial-gradient(ellipse_at_86%_14%,#a7cbf3,transparent_64%),radial-gradient(ellipse_at_15%_77%,#edf9ff,transparent_58%),radial-gradient(ellipse_at_65%_96%,#b8c9f0,transparent_66%)]",
    glaze: "bg-gradient-to-br from-white/55 via-white/5 to-white/15",
  },
};
let supportsWebGL: boolean | undefined;

function subscribe(listener: () => void) {
  const query = window.matchMedia(animationQuery);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

function canAnimate() {
  if (!window.matchMedia(animationQuery).matches) return false;
  return supportsWebGL ??= Boolean(document.createElement("canvas").getContext("webgl2"));
}

export function GrainBackdrop({ tone = "brand" }: { tone?: keyof typeof palettes }) {
  const { preferences } = usePreferences();
  const animated = useSyncExternalStore(subscribe, canAnimate, () => false) && !preferences.reduceMotion;
  const palette = palettes[tone];
  const light = tone === "light";

  return <div aria-hidden="true" className={`pointer-events-none absolute inset-0 -z-10 ${palette.background}`}>
    {animated && <GrainGradient
      speed={light ? 0.4 : 1} scale={1} rotation={0} offsetX={0} offsetY={0}
      softness={0.5} intensity={0.5} noise={light ? 0.2 : 0.25} shape="corners" frame={2854.5}
      colors={palette.colors} colorBack={palette.base} minPixelRatio={light ? 1 : undefined}
      maxPixelCount={light ? 640_000 : undefined} className="absolute inset-0 size-full"
    />}
    <div className={`absolute inset-0 ${palette.glaze}`} />
  </div>;
}
