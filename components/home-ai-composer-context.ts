"use client";

import { createContext } from "react";
import type { WorkspaceAiLaunchDetail } from "@/lib/ai/launch";
import type { AiPartnerState } from "@/lib/ai/partner-state";

export const HomeAiComposerContext = createContext<{
  mode: WorkspaceAiLaunchDetail["mode"];
  partnerState: AiPartnerState;
  partnerMotionEnabled: boolean;
  register: (element: HTMLDivElement | null) => void;
} | null>(null);
