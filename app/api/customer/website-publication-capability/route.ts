import {
  catalogWebsitePublicationCapability, currentWebsitePublicationCapability, faviconWebsitePublicationCapability, guestChatWebsitePublicationCapability, managedLogoWebsitePublicationCapability,
  responsiveHeaderWebsitePublicationCapability, sharedContentWebsitePublicationCapability, storefrontWebsitePublicationCapability, websitePublicationCapability,
} from "@/lib/website-publication";

export function GET(request: Request) {
  const format = new URL(request.url).searchParams.get("format");
  const capability = [currentWebsitePublicationCapability, managedLogoWebsitePublicationCapability, catalogWebsitePublicationCapability,
    storefrontWebsitePublicationCapability, responsiveHeaderWebsitePublicationCapability, sharedContentWebsitePublicationCapability, guestChatWebsitePublicationCapability,
    faviconWebsitePublicationCapability,
  ].find(item => item.websitePublicationFormat === format) ?? websitePublicationCapability;
  return Response.json(capability, { headers: { "Cache-Control": "no-store" } });
}
