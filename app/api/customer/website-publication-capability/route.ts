import { websitePublicationCapability } from "@/lib/website-publication";

export function GET() {
  return Response.json(websitePublicationCapability, { headers: { "Cache-Control": "no-store" } });
}
