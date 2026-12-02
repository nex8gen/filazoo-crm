"use client";

import { createContext } from "react";
import type { WorkspaceAiLaunchDetail } from "@/lib/ai/launch";

export const HomeAiComposerContext = createContext<{
  mode: WorkspaceAiLaunchDetail["mode"];
  register: (element: HTMLDivElement | null) => void;
} | null>(null);
