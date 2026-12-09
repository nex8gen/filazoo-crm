import type { AppLanguage } from "../app-language.ts";

export const aiPartnerNames = {
  chat: "Ein",
  agent: "Rob",
} as const;

export const aiPartnerNamesZh = {
  chat: "爱因",
  agent: "萝卜",
} as const;

export function getAiPartnerName(role: keyof typeof aiPartnerNames, language: AppLanguage) {
  return (language === "zh-CN" ? aiPartnerNamesZh : aiPartnerNames)[role];
}
