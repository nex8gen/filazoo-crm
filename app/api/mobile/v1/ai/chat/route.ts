import { POST as workspaceChat } from "@/app/api/ai/assistant/route";
import { mobileChatResponse } from "@/lib/mobile/ai";
import { withMobileWorkspace } from "@/lib/mobile/auth";

export const maxDuration = 120;

export function POST(request: Request) {
  return withMobileWorkspace(request, member => mobileChatResponse(request, member, workspaceChat));
}
