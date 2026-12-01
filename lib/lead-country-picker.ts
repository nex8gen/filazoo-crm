import { countryFlagCode } from "./country-flags.ts";

export type LeadCountryRegion =
  | "asia"
  | "north-america"
  | "south-america"
  | "europe"
  | "africa"
  | "oceania"
  | "antarctica";

export type LeadCountryGroup = "all" | "common" | "popular" | LeadCountryRegion;

export type LeadCountryOption = {
  value: string;
  label: string;
  code: string | null;
  region: LeadCountryRegion | null;
};

export const leadCountryGroups: readonly { id: LeadCountryGroup; label: string }[] = [
  { id: "common", label: "Common" },
  { id: "popular", label: "Popular" },
  { id: "all", label: "All" },
  { id: "asia", label: "Asia" },
  { id: "north-america", label: "North America" },
  { id: "south-america", label: "South America" },
  { id: "europe", label: "Europe" },
  { id: "africa", label: "Africa" },
  { id: "oceania", label: "Oceania" },
  { id: "antarctica", label: "Antarctica" },
];

// Start with UN M49 geographic groups, fold Central America and the Caribbean into
// North America, and include additional territories recognized by the directory.
const regionCodes: Record<LeadCountryRegion, string> = {
  asia: "ae af am az bd bh bn bt cn cy ge hk id il in iq ir jo jp kg kh kp kr kw kz la lb lk mm mn mo mv my np om ph pk ps qa sa sg sy th tj tl tm tr tw uz vn ye",
  "north-america": "ag ai aw bb bl bm bq bs bz ca cp cr cu cw dm do gd gl gp gt hn ht jm kn ky lc mf mq ms mx ni pa pm pr sv sx tc tt us vc vg vi",
  "south-america": "ar bo br bv cl co ec fk gf gs gy pe py sr uy ve",
  europe: "ad al at ax ba be bg by ch cq cz de dk ee es fi fo fr gb gg gi gr hr hu ie im is it je li lt lu lv mc md me mk mt nl no pl pt ro rs ru se si sj sk sm ua va xk",
  africa: "ao bf bi bj bw cd cf cg ci cm cv dg dj dz ea eg eh er et ga gh gm gn gq gw ic io ke km lr ls ly ma mg ml mr mu mw mz na ne ng re rw sc sd sh sh-ac sh-ta sl sn so ss st sz td tf tg tn tz ug yt za zm zw",
  oceania: "as au cc ck cx fj fm gu hm ki mh mp nc nf nr nu nz pf pg pn pw sb tk to tv um vu wf ws",
  antarctica: "aq",
};

const regionByCode = new Map(
  (Object.keys(regionCodes) as LeadCountryRegion[]).flatMap((region) =>
    regionCodes[region].split(" ").map((code) => [code, region] as const),
  ),
);

const suggestedCodes = {
  common: ["us", "ie", "sa", "gb", "pl"],
  popular: ["us", "gb", "de", "ca", "au", "fr", "in", "ae", "jp", "sa", "sg", "br"],
};

// These territory codes have locale names but no icon in public/flags.
const codesWithoutFlags = new Set(["cq", "ea"]);
const englishRegionNames = new Intl.DisplayNames("en", { type: "region", fallback: "none" });
const chineseRegionNames = new Intl.DisplayNames("zh-CN", { type: "region", fallback: "none" });
const countryAliases = new Map([
  ["macao", "mo"], ["palestine", "ps"],
  ["澳门", "mo"], ["巴勒斯坦", "ps"], ["阿联酋", "ae"],
]);

function normalizeCountrySearch(value: string) {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function regionName(names: Intl.DisplayNames, code: string) {
  // The SVGs for Ascension Island and Tristan da Cunha have a shared sh- prefix.
  return names.of(code.slice(-2).toUpperCase());
}

const codeByEnglishRegionName = new Map(
  Array.from(regionByCode.keys()).flatMap((code) => {
    const label = regionName(englishRegionNames, code);
    return label ? [[normalizeCountrySearch(label), code] as const] : [];
  }),
);

function resolveCountryCode(value: string, normalized: string) {
  return countryAliases.get(normalized) ?? countryFlagCode(value) ?? codeByEnglishRegionName.get(normalized) ?? null;
}

export function makeLeadCountryOptions(countries: readonly string[], language: string): LeadCountryOption[] {
  const names = new Intl.DisplayNames([language, "en"], { type: "region", fallback: "none" });
  const collator = new Intl.Collator(language, { sensitivity: "base" });

  return Array.from(new Set(countries), (value) => {
    const code = resolveCountryCode(value, normalizeCountrySearch(value));
    const region = code ? regionByCode.get(code) ?? null : null;
    const localized = code && region ? regionName(names, code) : undefined;
    const flagCode = code && !codesWithoutFlags.has(code) ? code : null;

    return { value, label: localized ?? value, code: flagCode, region };
  }).sort((a, b) => collator.compare(a.label, b.label));
}

export function filterLeadCountryOptions(
  options: readonly LeadCountryOption[],
  group: LeadCountryGroup,
  query: string,
): LeadCountryOption[] {
  const normalizedQuery = normalizeCountrySearch(query);

  if (normalizedQuery) {
    const queryCode = resolveCountryCode(query, normalizedQuery);

    return options.filter(({ value, label, code: flagCode, region }) => {
      const normalizedValue = normalizeCountrySearch(value);
      const code = flagCode ?? resolveCountryCode(value, normalizedValue);
      if (code && (code === queryCode || code === normalizedQuery)) return true;

      const chineseLabel = code && region ? regionName(chineseRegionNames, code) : undefined;
      const englishLabel = code && region ? regionName(englishRegionNames, code) : undefined;
      return normalizedValue.includes(normalizedQuery) || [label, chineseLabel, englishLabel]
        .some((name) => name && normalizeCountrySearch(name).includes(normalizedQuery));
    });
  }

  if (group === "all") return [...options];

  if (group === "common" || group === "popular") {
    return suggestedCodes[group].flatMap((code) => options.filter((option) => option.code === code));
  }

  return options.filter((option) => option.region === group);
}
