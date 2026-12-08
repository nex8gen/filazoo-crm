import { Suspense } from "react";
import { PortalDomainPage } from "@/components/portal-domain-page";
import { WebsiteLoadingSkeleton } from "@/components/loading-skeletons";
import { portalDomainMetadata } from "@/lib/data/website-metadata";
import type { WebsiteSearchParams } from "@/lib/data/website-page-commerce";

export function generateMetadata() {
  return portalDomainMetadata();
}

export default function Page({ searchParams }: { searchParams?: Promise<WebsiteSearchParams> }) {
  return <Suspense fallback={<WebsiteLoadingSkeleton />}><PortalDomainPage searchParams={searchParams} /></Suspense>;
}
