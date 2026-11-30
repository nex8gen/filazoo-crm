import { ArrowUpRight, FileText } from "lucide-react";
import type { HistoryDetail, HistoryMessage } from "@/lib/ai/chat-history";

type AttachmentMessage = Pick<HistoryMessage, "id" | "role" | "images" | "files" | "attachmentNames">;

type ConversationFile = {
  key: string;
  messageId: string;
  name: string;
  kind: "image" | "file" | "saved";
  previewUrl?: string;
};

export function conversationFiles(messages: readonly AttachmentMessage[], savedAttachments: HistoryDetail["attachments"] = []): ConversationFile[] {
  const loaded = new Set(messages.map(({ id }) => id));
  const earlier: AttachmentMessage[] = savedAttachments
    .filter(({ messageId }) => !loaded.has(messageId))
    .map(({ messageId, names }) => ({ id: messageId, role: "user", attachmentNames: names }));
  return [...earlier, ...messages].flatMap(({ id, role, images, files, attachmentNames }) => {
    if (role !== "user") return [];
    const liveFiles: ConversationFile[] = [
      ...(images ?? []).map(({ name, dataUrl }, index) => ({
        key: `${id}-image-${index}`,
        messageId: id,
        name,
        kind: "image" as const,
        previewUrl: /^data:image\/(jpeg|png|webp);base64,/.test(dataUrl) ? dataUrl : undefined,
      })),
      ...(files ?? []).map(({ name }, index) => ({
        key: `${id}-file-${index}`,
        messageId: id,
        name,
        kind: "file" as const,
      })),
    ];
    if (liveFiles.length) return liveFiles;
    return (attachmentNames ?? []).map((name, index) => ({
      key: `${id}-saved-${index}`,
      messageId: id,
      name,
      kind: "saved",
    }));
  });
}

export function AiConversationFiles({ files, onSelectMessage, disabled }: {
  files: readonly ConversationFile[];
  onSelectMessage: (messageId: string) => void;
  disabled: boolean;
}) {
  return <>
    <ul className="space-y-1.5">
      {files.map((file) => <li key={file.key}>
        <button type="button" disabled={disabled} onClick={() => onSelectMessage(file.messageId)} className="group flex w-full min-w-0 items-center gap-2.5 rounded-xl border border-border/70 bg-background p-2 text-left transition-colors enabled:hover:border-ai-accent/35 enabled:hover:bg-ai-accent/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60">
          <span className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-lg bg-ai-accent/10 text-ai-foreground">
            {file.previewUrl ? (
              // The local data URL is already sized for previews.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={file.previewUrl} alt="" className="size-full object-cover" decoding="async" />
            ) : <FileText aria-hidden="true" className="size-4" />}
          </span>
          <span className="min-w-0 flex-1">
            <span data-no-translate title={file.name} className="block truncate text-sm font-medium leading-tight">{file.name}</span>
            <span className="block text-xs text-muted-foreground">{file.kind === "image" ? "Image" : "File"}</span>
          </span>
          <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" />
        </button>
      </li>)}
    </ul>
    {files.some((file) => file.kind === "saved") ? <p className="mt-3 px-1 text-xs leading-5 text-muted-foreground">Saved conversations keep file names. Reattach a file to use it again.</p> : null}
  </>;
}
