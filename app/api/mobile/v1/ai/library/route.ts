import { mobileLibraryPage } from "@/lib/mobile/ai-library";
import { withMobileWorkspace } from "@/lib/mobile/auth";

export function GET(request: Request) {
  return withMobileWorkspace(request, member => mobileLibraryPage(request, member));
}
