import { mobileLibraryFile } from "@/lib/mobile/ai-library";
import { withMobileWorkspace } from "@/lib/mobile/auth";

export const maxDuration = 90;

export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return withMobileWorkspace(request, async member => mobileLibraryFile(request, member, (await context.params).id));
}
