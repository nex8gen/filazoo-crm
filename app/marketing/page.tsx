import type { Metadata } from "next";
import { MarketingSite } from "@/components/marketing/marketing-site";
import { MARKETING_ORIGIN } from "@/lib/marketing";

const title = "NewAI | AI CRM from First Inquiry to Purchase Order";
const description = "NewAI connects buyers, business email, AI follow-ups, quotations, purchase orders, and invoices in one workspace for B2B sales teams and wholesalers.";
const socialImage = { url: "/marketing/social-card.png", width: 1200, height: 630, alt: "NewAI AI CRM for B2B sales. From first inquiry to purchase order." };

export const metadata: Metadata = {
  metadataBase: new URL(MARKETING_ORIGIN),
  title: { absolute: title },
  description,
  alternates: { canonical: "/" },
  robots: { index: true, follow: true },
  openGraph: { type: "website", siteName: "NewAI", title, description, url: "/", images: [socialImage] },
  twitter: { card: "summary_large_image", title, description, images: [socialImage.url] },
};

export default function MarketingPage() {
  return <MarketingSite />;
}
