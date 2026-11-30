"use client";

import type { ComponentPropsWithoutRef } from "react";
import { cn } from "cn";
import { LiveOrb, LiveOrbFace, WHITE } from "@/components/ui/live-orb";
import "./agent-icon.css";

type AgentMascotProps = ComponentPropsWithoutRef<"span"> & {
  liveSize?: number;
};

const backgroundImage = "var(--agent-orb-gradient)";

export function AgentMascot({ className, liveSize, ...props }: AgentMascotProps) {
  return (
    <span
      {...props}
      aria-hidden="true"
      className={cn("agent-orb inline-grid size-4 shrink-0 place-items-center align-middle", className)}
    >
      {liveSize !== undefined ? (
        <LiveOrb size={liveSize} variant="custom" eyeColor={WHITE.eyeColor} backgroundImage={backgroundImage} />
      ) : (
        <span className="relative block h-full aspect-square">
          <LiveOrbFace style={{ backgroundImage }} eyeColor={WHITE.eyeColor} />
        </span>
      )}
    </span>
  );
}
