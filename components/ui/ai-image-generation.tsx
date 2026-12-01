"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Download, Loader2, Paperclip } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createAiFailureDiagnostic, readAiFailureDiagnostic, type AiFailureDiagnostic } from "@/lib/ai/failure";
import { generatedImageExtension, MAX_IMAGE_PROMPT_LENGTH } from "@/lib/ai/image-generation";
import { notifyAiCreditsChanged } from "@/lib/billing/credit-events";

export type AiGeneratedImage = { file: File; url: string };

type GenerationState = { image: AiGeneratedImage | null; error: AiFailureDiagnostic | null; busy: boolean };
const emptyGeneration: GenerationState = { image: null, error: null, busy: false };

export function useAiImageGeneration(scope = "") {
  const [generations, setGenerations] = useState(() => new Map<string, GenerationState>());
  const running = useRef(new Map<string, AbortController>());
  const imageUrls = useRef(new Map<string, string>());
  const generation = generations.get(scope) ?? emptyGeneration;

  useEffect(() => {
    const requests = running.current;
    const urls = imageUrls.current;
    return () => {
      for (const controller of requests.values()) controller.abort();
      requests.clear();
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  const update = useCallback((fields: Partial<GenerationState>) => {
    setGenerations(current => new Map(current).set(scope, { ...(current.get(scope) ?? emptyGeneration), ...fields }));
  }, [scope]);

  const releaseImageUrl = useCallback(() => {
    const url = imageUrls.current.get(scope);
    if (url) URL.revokeObjectURL(url);
    imageUrls.current.delete(scope);
  }, [scope]);

  const cancel = useCallback(() => {
    const controller = running.current.get(scope);
    if (!controller) return;
    running.current.delete(scope);
    controller.abort();
    update({ busy: false });
  }, [scope, update]);

  const reset = useCallback(() => {
    cancel();
    releaseImageUrl();
    setGenerations(current => {
      if (!current.has(scope)) return current;
      const next = new Map(current);
      next.delete(scope);
      return next;
    });
  }, [cancel, releaseImageUrl, scope]);

  const generate = useCallback(async (prompt: string): Promise<boolean> => {
    const description = prompt.trim();
    if (running.current.has(scope)) return false;
    if (!description || description.length > MAX_IMAGE_PROMPT_LENGTH) {
      update({ error: createAiFailureDiagnostic("invalid_input") });
      return false;
    }
    const controller = new AbortController();
    running.current.set(scope, controller);
    update({ busy: true, error: null });
    try {
      const response = await fetch("/api/ai/image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: description }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => null) as { diagnostic?: unknown } | null;
        if (!controller.signal.aborted) update({ error: readAiFailureDiagnostic(failure?.diagnostic) ?? createAiFailureDiagnostic("unknown") });
        return false;
      }
      const blob = await response.blob();
      if (controller.signal.aborted) return false;
      const extension = generatedImageExtension(blob.type);
      if (!extension || !blob.size) {
        update({ error: createAiFailureDiagnostic("incomplete_output") });
        return false;
      }
      const file = new File([blob], `newai-image.${extension}`, { type: blob.type });
      const url = URL.createObjectURL(blob);
      releaseImageUrl();
      imageUrls.current.set(scope, url);
      update({ image: { file, url } });
      return true;
    } catch {
      if (!controller.signal.aborted) update({ error: createAiFailureDiagnostic("network") });
      return false;
    } finally {
      notifyAiCreditsChanged();
      if (running.current.get(scope) === controller) {
        running.current.delete(scope);
        if (!controller.signal.aborted) update({ busy: false });
      }
    }
  }, [releaseImageUrl, scope, update]);

  return { ...generation, generate, cancel, reset };
}

type ImageResultProps = { image: AiGeneratedImage; onAdd: (files: File[]) => Promise<boolean>; disabled?: boolean };

export function AiGeneratedImageResult({ image, onAdd, disabled }: ImageResultProps) {
  return <figure className="grid max-w-sm gap-3">
    {/* The provider result is a local object URL. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={image.url} alt="Generated image" className="aspect-square w-full rounded-xl bg-muted object-contain" />
    <GeneratedImageActions key={image.url} image={image} onAdd={onAdd} disabled={disabled} />
  </figure>;
}

function GeneratedImageActions({ image, onAdd, disabled }: ImageResultProps) {
  const [status, setStatus] = useState<"idle" | "attaching" | "attached" | "error">("idle");
  const attaching = status === "attaching";
  const attached = status === "attached";

  async function attach() {
    setStatus("attaching");
    try {
      setStatus(await onAdd([image.file]) ? "attached" : "error");
    } catch {
      setStatus("error");
    }
  }

  return <>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" nativeButton={false} render={<a href={image.url} download={image.file.name} />}>
        <Download aria-hidden="true" />Download image
      </Button>
      {attached ? <span role="status" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><Check aria-hidden="true" className="size-4" />Added to chat</span>
        : <Button size="sm" type="button" disabled={disabled || attaching} onClick={() => void attach()}>
          {attaching ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Paperclip aria-hidden="true" />}
          {attaching ? "Attaching image…" : "Attach to chat"}
        </Button>}
    </div>
    {status === "error" ? <p role="alert" className="text-xs text-destructive">This image could not be attached. You can still download it.</p> : null}
  </>;
}
