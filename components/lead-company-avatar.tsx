"use client";

import Image from "next/image";
import { Building2 } from "lucide-react";
import { useState } from "react";
import { publicResearchUrl } from "@/lib/ai/public-research-url";

function CompanyFavicon({ domain }: { domain: string }) {
  const [loaded, setLoaded] = useState(false);

  return <Image
    src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`}
    alt=""
    width={44}
    height={44}
    unoptimized
    referrerPolicy="no-referrer"
    onLoad={({ currentTarget }) => {
      // Missing favicons can arrive as a decodable 16×16 placeholder.
      setLoaded(currentTarget.naturalWidth > 16 && currentTarget.naturalHeight > 16);
    }}
    onError={() => setLoaded(false)}
    className={`absolute inset-0 size-full rounded-full bg-white object-contain p-1.5 ${loaded ? "opacity-100" : "opacity-0"}`}
  />;
}

export function LeadCompanyAvatar({ website, size = "sm" }: {
  website?: string | null;
  size?: "sm" | "lg";
}) {
  const url = publicResearchUrl(website ?? undefined);
  const domain = url ? new URL(url).hostname.replace(/\.$/, "") : null;
  const large = size === "lg";

  return <span aria-hidden="true" className={`relative inline-grid shrink-0 place-items-center rounded-full bg-brand-soft align-middle text-primary ring-1 ring-border/70 ${large ? "size-11" : "size-8"}`}>
    <Building2 className={large ? "size-6" : "size-[18px]"} />
    {domain ? <CompanyFavicon key={domain} domain={domain} /> : null}
  </span>;
}
