export const chatPartnerMediaDirectory = "/ai-partners/chat";

export const chatPartnerClips = [
  "ready", "greeting", "listening", "thinking", "responding", "clarifying", "error",
] as const;

export type ChatPartnerClip = (typeof chatPartnerClips)[number];

const chatPartnerVideoPaths = new Set(chatPartnerClips.map(clip => `${chatPartnerMediaDirectory}/${clip}.webm`));

export function isChatPartnerVideoPath(pathname: string) {
  return chatPartnerVideoPaths.has(pathname);
}
