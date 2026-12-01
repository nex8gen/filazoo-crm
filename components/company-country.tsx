import Image from "next/image";
import { Globe2 } from "lucide-react";
import { countryFlagCode } from "@/lib/country-flags";

export function CountryFlag({ country }: { country: string }) {
  const code = countryFlagCode(country);
  const label = country.trim() || "Unknown country";
  return <span className="inline-flex h-6 items-center gap-2" title={label}>
    {code ? <Image src={`/flags/${code}.svg`} alt="" width={24} height={18} className="h-[18px] w-6 rounded-sm object-cover ring-1 ring-border/50" /> : <Globe2 aria-hidden className="size-5 text-muted-foreground" />}
    <span>{label}</span>
  </span>;
}
