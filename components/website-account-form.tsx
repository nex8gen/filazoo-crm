"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { portalWebsiteText } from "@/lib/portal-website-presentation";

export type WebsiteAccountMode = "sign-in" | "sign-up";
type WebsiteLanguage = Parameters<typeof portalWebsiteText>[0];

export async function submitWebsiteAccount(workspaceId: string, payload: { action: "sign-out" } | { action: WebsiteAccountMode; email: string; password: string }) {
  const response = await fetch("/api/customer/website-account", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, workspaceId }),
  });
  const result: { error?: string } | null = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || "Something went wrong. Please try again.");
}

export function WebsiteAccountForm({ mode, language, workspaceId, accountHref }: {
  mode: WebsiteAccountMode;
  language: WebsiteLanguage;
  workspaceId?: string;
  accountHref?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const siteText = (message: Parameters<typeof portalWebsiteText>[1]) => portalWebsiteText(language, message);
  const signup = mode === "sign-up";
  const preview = !workspaceId || !accountHref;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspaceId || !accountHref || busy) return;
    const fields = new FormData(event.currentTarget);
    const email = String(fields.get("email") ?? "");
    const password = String(fields.get("password") ?? "");
    if (signup && password !== fields.get("confirmation")) {
      setError(siteText("Passwords do not match."));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await submitWebsiteAccount(workspaceId, { action: mode, email, password });
      window.location.assign(accountHref);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : siteText("Something went wrong. Please try again."));
      setBusy(false);
    }
  }

  const fields = <>
    <label className="block text-sm">
      {siteText("Email address")}
      <Input name="email" type="email" autoComplete="username" disabled={preview} required maxLength={254} className="mt-1" />
    </label>
    <label className="block text-sm">
      {siteText("Password")}
      <Input name="password" type="password" autoComplete={signup ? "new-password" : "current-password"} disabled={preview} required
        minLength={signup ? 12 : undefined} maxLength={72} className="mt-1" />
    </label>
    {signup && <>
      <p className="text-xs text-muted-foreground">{siteText("Use 12–72 characters with uppercase, lowercase, a number, and a symbol.")}</p>
      <label className="block text-sm">
        {siteText("Confirm password")}
        <Input name="confirmation" type="password" autoComplete="new-password" disabled={preview} required maxLength={72} className="mt-1" />
      </label>
    </>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <Button type={preview ? "button" : "submit"} disabled={preview || busy} className="w-full">
      {busy ? siteText("Please wait…") : siteText(signup ? "Sign up" : "Sign in")}
    </Button>
  </>;
  return preview ? <div className="space-y-4">{fields}</div> : <form method="post" onSubmit={submit} className="space-y-4">{fields}</form>;
}
