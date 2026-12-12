import { POST as generateImage } from "@/app/api/ai/image/route";
import { mobileImageResponse } from "@/lib/mobile/ai";
import { withMobileWorkspace } from "@/lib/mobile/auth";

export const maxDuration = 90;

export function POST(request: Request) {
  return withMobileWorkspace(request, member => mobileImageResponse(request, member, generateImage));
}
