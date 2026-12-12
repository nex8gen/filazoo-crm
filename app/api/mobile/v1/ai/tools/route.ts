import { getAiSettings } from "@/lib/data/ai-settings";
import { mobileJson, withMobileWorkspace } from "@/lib/mobile/auth";

export function GET(request: Request) {
  return withMobileWorkspace(request, async () => {
    try {
      const { policy } = await getAiSettings();
      const chat = policy.enabled && policy.features.chat;
      return mobileJson({
        chat, attachments: chat && policy.features.images,
        webSearch: chat && policy.features.webSearch,
        createImage: policy.enabled && policy.features.images && (chat || policy.features.agent),
      });
    } catch {
      return mobileJson({ error: "Unable to verify the workspace AI settings.", code: "session_unavailable" }, 503);
    }
  });
}
