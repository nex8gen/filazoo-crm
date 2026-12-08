"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";
import { useSelectedLayoutSegment } from "next/navigation";
import { Toaster } from "@/components/ui/sonner";

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const segment = useSelectedLayoutSegment();
  const customerSurface = segment === "website" || segment === "customer";
  // The site owns its presentation. Keep the document's CRM tokens neutral,
  // including on custom domains rewritten to the customer route.
  return <NextThemesProvider attribute="class" defaultTheme="light" forcedTheme={customerSurface ? "light" : undefined} enableSystem disableTransitionOnChange>
    {children}
    {!customerSurface && <Toaster />}
  </NextThemesProvider>;
}
