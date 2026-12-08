import { Suspense } from "react";
import { notFound } from "next/navigation";
import { websiteRouteFromSegments } from "@/lib/portal-website-routes";
import { PortalDomainPage } from "@/components/portal-domain-page";
import { WebsiteLoadingSkeleton } from "@/components/loading-skeletons";
import { portalDomainMetadata } from "@/lib/data/website-metadata";
import type { WebsiteSearchParams } from "@/lib/data/website-page-commerce";

type Props = { params: Promise<{ page: string[] }>; searchParams?: Promise<WebsiteSearchParams> };

export async function generateMetadata({ params }: Props) {
  const page = websiteRouteFromSegments((await params).page);
  return portalDomainMetadata(page === "home" ? "" : page ?? "");
}

async function WebsitePage({ params, searchParams }: Props) {
  const page = websiteRouteFromSegments((await params).page);
  if (!page || page === "home") notFound();
  return <PortalDomainPage page={page} searchParams={searchParams} />;
}

export default function Page(props: Props) {
  return <Suspense fallback={<WebsiteLoadingSkeleton />}><WebsitePage {...props} /></Suspense>;
}
