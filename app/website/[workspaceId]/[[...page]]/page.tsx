import { Suspense } from "react";
import { PublicWebsitePage } from "@/components/public-website-page";
import { WebsiteLoadingSkeleton } from "@/components/loading-skeletons";
import { publicWebsiteMetadata } from "@/lib/data/website-metadata";
import type { WebsiteSearchParams } from "@/lib/data/website-page-commerce";
import { websiteRouteFromSegments } from "@/lib/portal-website-routes";

type Props = { params: Promise<{ workspaceId: string; page?: string[] }>; searchParams?: Promise<WebsiteSearchParams> };

export async function generateMetadata({ params }: Props) {
  const { workspaceId, page } = await params;
  return publicWebsiteMetadata(workspaceId, websiteRouteFromSegments(page) ?? "");
}

export default function Page(props: Props) {
  return <Suspense fallback={<WebsiteLoadingSkeleton />}><PublicWebsitePage {...props} /></Suspense>;
}
