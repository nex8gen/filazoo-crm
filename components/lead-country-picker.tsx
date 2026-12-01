"use client";

import Image from "next/image";
import { Popover } from "@base-ui/react/popover";
import { Tabs } from "@base-ui/react/tabs";
import { Check, ChevronDown, Globe2, Search } from "lucide-react";
import { useId, useMemo, useRef, useState, type RefObject } from "react";
import { useLanguage } from "@/components/language-provider";
import {
  filterLeadCountryOptions,
  leadCountryGroups,
  makeLeadCountryOptions,
  type LeadCountryGroup,
} from "@/lib/lead-country-picker";
import "./lead-country-picker.css";

type LeadCountryPickerProps = {
  countries: string[];
  value: string;
  disabled: boolean;
  onValueChange: (value: string) => void;
  anchor: RefObject<HTMLFormElement | null>;
};

function MarketFlag({ code }: { code: string | null }) {
  return code
    ? <Image className="lead-country-picker-flag" src={`/flags/${code}.svg`} alt="" width={20} height={15} />
    : <Globe2 className="lead-country-picker-flag" aria-hidden="true" />;
}

export function LeadCountryPicker({ countries, value, disabled, onValueChange, anchor }: LeadCountryPickerProps) {
  const { language, t } = useLanguage();
  const labelId = useId();
  const valueId = useId();
  const firstOption = useRef<HTMLButtonElement>(null);
  const optionsList = useRef<HTMLDivElement>(null);
  const [group, setGroup] = useState<LeadCountryGroup>("common");
  const [query, setQuery] = useState("");

  const options = useMemo(() => makeLeadCountryOptions(countries, language), [countries, language]);
  const groups = useMemo(() => leadCountryGroups.filter(({ id }) =>
    filterLeadCountryOptions(options, id, "").length > 0), [options]);
  const selection = options.find(option => option.value === value);
  const activeGroup = groups.some(item => item.id === group) ? group : groups[0]?.id ?? "all";
  const visibleOptions = filterLeadCountryOptions(options, activeGroup, query);

  return (
    <Popover.Root onOpenChange={open => { if (open) setQuery(""); }}>
      <Popover.Trigger
        type="button"
        className="lead-catalog-field lead-catalog-country lead-country-picker-trigger"
        aria-labelledby={`${labelId} ${valueId}`}
        disabled={disabled || !options.length}
      >
        <MarketFlag code={selection?.code ?? null} />
        <span className="lead-country-picker-trigger-copy">
          <span id={labelId} className="lead-country-picker-field-label">{t("Country filter")}</span>
          <span id={valueId} data-no-translate={selection ? true : undefined}>
            {selection?.label ?? t("All countries")}
          </span>
        </span>
        <ChevronDown aria-hidden="true" className="lead-catalog-field-chevron" />
      </Popover.Trigger>
      {!disabled && options.length > 0 ? <Popover.Portal>
        <Popover.Positioner anchor={anchor} align="start" sideOffset={8} collisionPadding={12} className="lead-country-picker-positioner">
          <Popover.Popup className="lead-country-picker-popup">
            <Popover.Title className="sr-only">{t("Country filter")}</Popover.Title>
            <div className="lead-country-picker-search">
              <Search aria-hidden="true" />
              <input
                type="search"
                aria-label={t("Search countries")}
                placeholder={t("Search countries")}
                autoComplete="off"
                value={query}
                onChange={event => {
                  setQuery(event.target.value);
                  if (optionsList.current) optionsList.current.scrollTop = 0;
                }}
                onKeyDown={event => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    firstOption.current?.focus();
                  } else if (event.key === "Enter" && visibleOptions.length === 1) {
                    event.preventDefault();
                    firstOption.current?.click();
                  }
                }}
              />
            </div>
            <div className="lead-country-picker-scope">
              <Popover.Close
                type="button"
                aria-pressed={!selection}
                className="lead-country-picker-option"
                onClick={() => onValueChange("")}
              >
                <MarketFlag code={null} />
                <span>{t("All countries")}</span>
                {!selection ? <Check className="lead-country-picker-selected" aria-hidden="true" /> : null}
              </Popover.Close>
            </div>
            <Tabs.Root
              className="lead-country-picker-tabs"
              value={activeGroup}
              onValueChange={next => {
                const selectedGroup = groups.find(item => item.id === next);
                if (selectedGroup) setGroup(selectedGroup.id);
                setQuery("");
              }}
            >
              <Tabs.List className="lead-country-picker-regions" aria-label={t("Market regions")}>
                {groups.map(item => (
                  <Tabs.Tab key={item.id} value={item.id} onClick={() => setQuery("")}>{t(item.label)}</Tabs.Tab>
                ))}
              </Tabs.List>
              <Tabs.Panel key={activeGroup} value={activeGroup} tabIndex={-1} ref={optionsList} className="lead-country-picker-options">
                {visibleOptions.length ? <ul className="lead-country-picker-grid">
                  {visibleOptions.map((option, index) =>
                    <li key={option.value}>
                      <Popover.Close
                        ref={index === 0 ? firstOption : undefined}
                        type="button"
                        aria-pressed={option.value === value}
                        className="lead-country-picker-option"
                        onClick={() => onValueChange(option.value)}
                      >
                        <MarketFlag code={option.code} />
                        <span data-no-translate>{option.label}</span>
                        {option.value === value ? <Check className="lead-country-picker-selected" aria-hidden="true" /> : null}
                      </Popover.Close>
                    </li>
                  )}
                </ul> : <p className="lead-country-picker-empty" role="status">{t("No countries found")}</p>}
              </Tabs.Panel>
            </Tabs.Root>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal> : null}
    </Popover.Root>
  );
}
