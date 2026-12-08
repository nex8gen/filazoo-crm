export const chatPartnerMediaDirectory = "/ai-partners/chat";
export const agentPartnerMediaDirectory = "/ai-partners/agent";

export const chatPartnerClips = [
  "ready", "greeting", "listening", "thinking", "responding", "clarifying", "error",
] as const;

export type ChatPartnerClip = (typeof chatPartnerClips)[number];

export const agentPartnerClips = [
  "ready", "greeting", "thinking", "working", "responding", "review", "complete",
] as const;

export type AgentPartnerClip = (typeof agentPartnerClips)[number];

const aiPartnerVideoPaths = new Set([
  ...chatPartnerClips.map(clip => `${chatPartnerMediaDirectory}/${clip}.webm`),
  ...agentPartnerClips.map(clip => `${agentPartnerMediaDirectory}/${clip}.webm`),
]);

export function isAiPartnerVideoPath(pathname: string) {
  return aiPartnerVideoPaths.has(pathname);
}
