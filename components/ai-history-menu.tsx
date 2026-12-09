"use client";
import { NotificationToast } from "@/components/ui/notification-toast";

import { useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Archive, ArchiveRestore, ArrowLeft, History, LoaderCircle, MoreHorizontal, Pin, PinOff, Pencil, RefreshCw, Search, Settings2, SquarePen, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { Conversation } from "@/lib/ai/chat-history";
import type { AiConversationController } from "./use-ai-conversation";
import { HistoryHttpError, requestHistoryJson } from "@/lib/ai/history-http";
import { useAiHistoryList } from "@/components/use-ai-history-list";
import type { HistoryListCache } from "@/lib/ai/history-list-cache";

export function HistoryFailure({ message, signIn, disabled, onRetry, inline = false }: { message: string; signIn: boolean; disabled: boolean; onRetry: () => void; inline?: boolean }) {
  const pathname = usePathname();
  const content = <>
    <p>{message}</p>
    {signIn ? <><a className="underline" href={`/login?${new URLSearchParams({ next: pathname || "/" })}`} target="_blank" rel="noopener noreferrer" onClick={(event) => { event.currentTarget.href = `/login?${new URLSearchParams({ next: window.location.pathname + window.location.search + window.location.hash })}`; }}>Sign in in a new tab</a><p className="text-muted-foreground">Keep this tab open to preserve your edits. After signing in, return here and retry.</p></> : null}
    <button type="button" className="underline disabled:opacity-50" disabled={disabled} onClick={onRetry}>Retry loading conversations</button>
  </>;
  return inline ? <div role="status" className="space-y-1 px-2 text-xs text-muted-foreground">{content}</div> : <NotificationToast>{content}</NotificationToast>;
}
type AiHistoryMenuProps = {
  history: AiConversationController;
  disabled: boolean;
  onNew: () => void;
  onRetry?: () => void;
  onClose?: () => void;
  onSettings?: () => void;
  onSelect?: () => void;
  cache?: HistoryListCache;
  closeLabel?: string;
  presentation?: "menu" | "rail";
  railHeader?: { brand: ReactNode; trailingAction: ReactNode };
  railAction?: ReactNode;
};

export function AiHistoryMenu({ history, disabled, onNew, onRetry, onClose, onSettings, onSelect, cache, closeLabel = "Close AI workspace", presentation = "menu", railHeader, railAction }: AiHistoryMenuProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [archived, setArchived] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const rail = presentation === "rail";
  const showHistory = rail || open;
  const all = history.browseAll;
  const list = useAiHistoryList({ scope: history.scope, all, page: history.browsePage, search, archived }, showHistory, cache, history.conversation);
  const { items, loading, unavailable } = list;
  const [mutationError, setMutationError] = useState<Error | null>(null);
  const error = mutationError ?? list.error;
  const signIn = error instanceof HistoryHttpError && error.status === 401;
  const inlineListError = !mutationError && !signIn && items.length > 0;
  const [editing, setEditing] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  const [mutating, setMutating] = useState(false);
  const blocked = disabled || history.loading || mutating;
  const mutationBlocked = disabled || mutating;
  const searching = Boolean(search.trim());
  const historyLabel = archived ? "Archived" : "Search results";
  const groups = rail && !archived && !searching
    ? [{ label: "Pinned", items: items.filter(item => item.pinned) }, { label: "Recent", items: items.filter(item => !item.pinned) }].filter(group => group.items.length)
    : [{ label: rail ? historyLabel : "", items }];
  const firstRailLabel = groups[0]?.label || "Recent";

  function closeSearch() {
    setSearchOpen(false);
    setSearch("");
  }

  function retryList() {
    setOpen(true);
    setMutationError(null);
    list.refresh();
  }

  async function change(item: Conversation, patch?: { title?: string; pinned?: boolean; archived?: boolean }) {
    if (item.pending) return;
    setMutating(true); setMutationError(null);
    try {
      await requestHistoryJson(`/api/ai/history/${item.id}`, { method: patch ? "PATCH" : "DELETE", headers: { "Content-Type": "application/json" }, body: patch ? JSON.stringify(patch) : undefined });
      list.change(item.id, patch);
      setDeleting(null); setEditing(null); list.refresh();
      if (!patch) history.forget(item.id);
      if (history.conversation?.id === item.id && (!patch || patch.archived)) onNew();
      else if (history.conversation?.id === item.id && patch) history.update(patch);
    } catch (error) { setMutationError(error instanceof Error ? error : new Error("Unable to update history.")); }
    finally { setMutating(false); }
  }

  return <div className={rail ? "flex h-full min-h-0 min-w-0 flex-col px-2.5 pb-2" : "shrink-0 border-b px-2 py-1.5"}>
    {rail ? <>
      <header className="flex min-h-11 shrink-0 items-center gap-1 ps-2">
        <div className="flex min-w-0 flex-1 items-center gap-2 text-base font-semibold tracking-tight">{railHeader?.brand}</div>
        <Button type="button" id="workspace-ai-history-search-toggle" variant="ghost" size="icon-sm" aria-label="Search conversations" title="Search conversations" aria-expanded={searchOpen} aria-controls="workspace-ai-history-search" className="text-muted-foreground hover:bg-foreground/5 aria-expanded:bg-foreground/5" onClick={() => { if (searchOpen) closeSearch(); else setSearchOpen(true); }}>
          <Search aria-hidden="true" />
        </Button>
        {railHeader?.trailingAction}
      </header>
      <div className="mb-2 grid shrink-0">
        <Button type="button" variant="ghost" size="sm" disabled={mutationBlocked} className="h-9 justify-start gap-2 px-2 text-[13px] hover:bg-foreground/5" onClick={onNew}>
          <SquarePen className="text-ai-foreground" aria-hidden="true" />
          New chat
        </Button>
        {railAction}
      </div>
    </> : <header className="flex min-h-8 min-w-0 items-center gap-1">
      {onClose ? <Button type="button" variant="ghost" size="icon-xs" className="shrink-0 text-muted-foreground" aria-label={open ? "Back to conversation" : closeLabel} title={open ? "Back to conversation" : closeLabel} onClick={() => { if (open) setOpen(false); else onClose(); }}><ArrowLeft aria-hidden="true" /></Button> : null}
      <h2 className="min-w-0 flex-1 truncate px-1 text-xs font-medium" title={history.conversation?.title || "New conversation"}>{history.loading ? "Loading history…" : history.conversation ? <span data-no-translate>{history.conversation.title}</span> : "New conversation"}</h2>
      <div role="group" aria-label="Conversation actions" className="flex shrink-0 items-center gap-0.5 text-muted-foreground">
        <DropdownMenu>
          <DropdownMenuTrigger disabled={mutationBlocked} render={<Button type="button" variant="ghost" size="icon-xs" aria-label="More conversation actions" title="More actions" />}><MoreHorizontal aria-hidden="true" /></DropdownMenuTrigger>
          <DropdownMenuContent align="end" positionerClassName="z-[80]" className="w-56">
            {history.conversation ? <>
              <DropdownMenuItem disabled={blocked || history.conversation.pending} onClick={() => void change(history.conversation!, { pinned: !history.conversation!.pinned })}>{history.conversation.pinned ? <PinOff /> : <Pin />}{history.conversation.pinned ? "Unpin conversation" : "Pin conversation"}</DropdownMenuItem>
              <DropdownMenuItem disabled={blocked || history.conversation.pending} onClick={() => void change(history.conversation!, { archived: !history.conversation!.archived })}>{history.conversation.archived ? <ArchiveRestore /> : <Archive />}{history.conversation.archived ? "Restore conversation" : "Archive conversation"}</DropdownMenuItem>
            </> : null}
            <DropdownMenuItem onClick={() => { setArchived(true); setOpen(true); }}><Archive />Archived conversations</DropdownMenuItem>
            <DropdownMenuItem disabled={loading} onClick={() => { setOpen(true); setMutationError(null); list.refresh(); }}><RefreshCw />Refresh history</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button type="button" variant={open ? "secondary" : "ghost"} size="icon-xs" disabled={disabled} aria-label="History" title="Conversation history" aria-expanded={open} onClick={() => setOpen(!open)}><History aria-hidden="true" /></Button>
        {onSettings ? <Button type="button" variant="ghost" size="icon-xs" aria-label="AI settings" title="AI settings" onClick={onSettings}><Settings2 aria-hidden="true" /></Button> : null}
        <Button type="button" variant="ghost" size="icon-xs" disabled={mutationBlocked} aria-label="New chat" title="New chat" onClick={() => { setOpen(false); onNew(); }}><SquarePen aria-hidden="true" /></Button>
      </div>
    </header>}
    {!rail && history.error ? <><HistoryFailure message={history.error} signIn={history.errorStatus === 401} disabled={disabled || history.loading} onRetry={() => { onRetry?.(); history.retry(); setMutationError(null); list.refresh(); }} />{history.errorStatus !== 401 ? <button type="button" className="mt-1 text-xs underline" disabled={disabled} onClick={() => { history.newConversation(); onNew(); }}>Start a new conversation</button> : null}</> : null}
    {error && !showHistory ? <HistoryFailure message={error.message} signIn={signIn} disabled={disabled || loading} onRetry={retryList} /> : null}
    {showHistory ? <section aria-label="Saved conversation history" className={rail ? "flex min-h-0 flex-1 flex-col" : "mt-3 max-h-[45dvh] space-y-3 overflow-y-auto pb-2"}>
      {rail ? <>
        <div id="workspace-ai-history-search" hidden={!searchOpen} className="relative mb-2 shrink-0 px-0.5">
          {searchOpen ? <>
            <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input autoFocus aria-label="Search saved conversations" className="h-8 border-border/70 pl-8 md:text-xs" value={search} maxLength={160} onChange={(e) => setSearch(e.target.value)} placeholder="Search saved conversations" onKeyDown={(event) => { if (event.key === "Escape") { closeSearch(); document.getElementById("workspace-ai-history-search-toggle")?.focus(); } }} />
          </> : null}
        </div>
        {archived ? <Button type="button" size="xs" variant="ghost" className="self-start px-2 text-muted-foreground" onClick={() => setArchived(false)}><ArrowLeft aria-hidden="true" />Recent conversations</Button> : null}
        <div className="flex shrink-0 items-center justify-between gap-2 ps-2">
          <h2 className="text-xs font-semibold text-muted-foreground">{firstRailLabel}</h2>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon-xs" className="text-muted-foreground hover:bg-foreground/5" aria-label="History options" title="History options" />}><MoreHorizontal aria-hidden="true" /></DropdownMenuTrigger>
            <DropdownMenuContent align="end" positionerClassName="z-[80]">
              <DropdownMenuItem onClick={() => setArchived(!archived)}>{archived ? <History /> : <Archive />}{archived ? "Recent conversations" : "Archived conversations"}</DropdownMenuItem>
              <DropdownMenuItem disabled={loading} onClick={() => { setMutationError(null); list.refresh(); }}><RefreshCw />Refresh history</DropdownMenuItem>
              {onSettings ? <DropdownMenuItem onClick={onSettings}><Settings2 />AI settings</DropdownMenuItem> : null}
              {onClose ? <DropdownMenuItem onClick={onClose}><ArrowLeft />{closeLabel}</DropdownMenuItem> : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </> : <div className="space-y-3">
        <p className="text-xs text-muted-foreground"><span>{all ? "History from all pages" : "History for this page"}</span>{" · "}<span>Automatically deleted after 7 days, including pinned and archived conversations.</span></p>
        <label className="block"><span className="sr-only">Search saved conversations</span><Input value={search} maxLength={160} onChange={(e) => setSearch(e.target.value)} placeholder="Search titles and messages…" /></label>
        <div className="flex items-center gap-2">
          <Button type="button" size="xs" aria-pressed={!archived} variant={!archived ? "secondary" : "ghost"} onClick={() => setArchived(false)}>Recent</Button>
          <Button type="button" size="xs" aria-pressed={archived} variant={archived ? "secondary" : "ghost"} onClick={() => setArchived(true)}>Archived</Button>
        </div>
      </div>}
      <div className={rail ? "min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain pb-2" : "space-y-3"}>
        {error ? <HistoryFailure message={error.message} signIn={signIn} disabled={disabled || loading} onRetry={retryList} inline={inlineListError} /> : null}
        {unavailable ? <p className="text-xs text-muted-foreground">Some conversations are unavailable because their records or access have changed.</p> : null}
        {loading && !items.length ? <p role="status" className={rail ? "px-2 py-1 text-xs text-muted-foreground" : "text-xs text-muted-foreground"}>Loading conversations…</p> : !error && list.loaded && !items.length ? <p className={rail ? "px-2 py-1 text-xs text-muted-foreground" : "py-3 text-xs text-muted-foreground"}>{searching ? "No matching conversations." : archived ? "No archived conversations." : "Your saved conversations will appear here."}</p> : null}
        {groups.map(group => <div key={group.label}>
          {group.label && group.label !== firstRailLabel && group.items.length ? <h2 className="mb-1 px-2 text-xs font-semibold text-muted-foreground">{group.label}</h2> : null}
          <ul className={rail ? "space-y-px" : "space-y-2"}>
          {group.items.map((item) => {
            const current = history.conversation?.id === item.id;
            return <li key={item.id} className={rail ? `group/conversation rounded-md ${current ? "bg-ai-soft" : "hover:bg-foreground/5 focus-within:bg-foreground/5"}` : `rounded-lg border p-2 ${current ? "border-ai-accent/40 bg-ai-accent/5" : ""}`}>
              <div className={rail ? "flex min-h-8 items-center gap-0.5 ps-1 pe-0.5" : "flex items-center gap-2"}>
                {editing === item.id && !item.pending ? <form className="flex min-w-0 flex-1 items-center gap-1" onSubmit={(e) => { e.preventDefault(); void change(item, { title }); }}><Input autoFocus className="min-w-0 flex-1" aria-label="Conversation title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} /><Button size="xs" type="submit" disabled={blocked || !title.trim()}>Save</Button><Button size="icon-xs" variant="ghost" type="button" aria-label="Cancel rename" onClick={() => setEditing(null)}><X /></Button></form> : <>
                  <button type="button" disabled={blocked} aria-current={current || undefined} title={`${item.title} · ${new Date(item.updated_at).toLocaleString(undefined, { timeZone: "Asia/Shanghai", dateStyle: "medium", timeStyle: "short" })} · ${item.mode === "agent" ? "Agent" : "Chat"}${all ? ` · ${item.pathname}` : ""}`} onClick={() => { if (!rail) setOpen(false); onSelect?.(); void history.open(item.id); }} className={rail ? `flex min-h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md px-1 text-start text-[13px] disabled:opacity-50 ${current ? "font-medium text-ai-foreground" : "text-foreground"}` : "min-w-0 flex-1 rounded py-1 text-left focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"}>
                    {rail && item.pinned && group.label !== "Pinned" ? <Pin className="size-3 shrink-0 text-muted-foreground" aria-label="Pinned" /> : null}
                    <span data-no-translate className={rail ? "truncate" : "block truncate text-xs font-medium"}>{!rail && item.pinned ? "📌 " : ""}{item.title}</span>
                  </button>
                  {item.pending ? <span role="status" className="pr-1"><LoaderCircle aria-hidden="true" className="size-3 text-ai-foreground motion-safe:animate-spin" /><span className="sr-only">Reply in progress</span></span> : rail ? <DropdownMenu>
                    <DropdownMenuTrigger disabled={mutationBlocked} render={<Button type="button" size="icon-xs" variant="ghost" className="shrink-0 text-muted-foreground transition-opacity group-hover/conversation:opacity-100 group-focus-within/conversation:opacity-100 data-popup-open:opacity-100 pointer-fine:opacity-0" aria-label={`Actions for ${item.title}`} title="Conversation actions" />}><MoreHorizontal aria-hidden="true" /></DropdownMenuTrigger>
                    <DropdownMenuContent align="end" positionerClassName="z-[90]">
                      <DropdownMenuItem disabled={blocked} onClick={() => void change(item, { pinned: !item.pinned })}>{item.pinned ? <PinOff /> : <Pin />}{item.pinned ? "Unpin conversation" : "Pin conversation"}</DropdownMenuItem>
                      <DropdownMenuItem disabled={blocked} onClick={() => { setEditing(item.id); setTitle(item.title); }}><Pencil />Rename conversation</DropdownMenuItem>
                      <DropdownMenuItem disabled={blocked} onClick={() => void change(item, { archived: !item.archived })}>{archived ? <ArchiveRestore /> : <Archive />}{archived ? "Restore conversation" : "Archive conversation"}</DropdownMenuItem>
                      <DropdownMenuItem variant="destructive" disabled={mutationBlocked} onClick={() => setDeleting(item.id)}><Trash2 />Delete conversation</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu> : <div className="flex shrink-0 items-center gap-0.5">
                    <Button type="button" size="icon-xs" variant="ghost" disabled={blocked} aria-label={item.pinned ? "Unpin conversation" : "Pin conversation"} title={item.pinned ? "Unpin" : "Pin"} onClick={() => void change(item, { pinned: !item.pinned })}>{item.pinned ? <PinOff /> : <Pin />}</Button>
                    <Button type="button" size="icon-xs" variant="ghost" disabled={blocked} aria-label="Rename conversation" title="Rename" onClick={() => { setEditing(item.id); setTitle(item.title); }}><Pencil /></Button>
                    <Button type="button" size="icon-xs" variant="ghost" disabled={blocked} aria-label={archived ? "Restore conversation" : "Archive conversation"} title={archived ? "Restore" : "Archive"} onClick={() => void change(item, { archived: !item.archived })}>{archived ? <ArchiveRestore /> : <Archive />}</Button>
                    <Button type="button" size="icon-xs" variant="ghost" disabled={mutationBlocked} aria-label="Delete conversation" title="Delete" className="text-destructive" onClick={() => setDeleting(item.id)}><Trash2 /></Button>
                  </div>}
                </>}
              </div>
              {deleting === item.id && !item.pending ? <div className={rail ? "px-2 pb-2 text-xs" : "mt-2 text-xs"}><p>Delete this conversation and its messages? Pending proposals are cancelled. Completed CRM actions stay in the audit log.</p><div className="mt-2 flex flex-wrap gap-2"><Button type="button" size="xs" variant="destructive" disabled={mutationBlocked} onClick={() => void change(item)}>Delete permanently</Button><Button type="button" size="xs" variant="ghost" disabled={mutating} onClick={() => setDeleting(null)}>Cancel</Button></div></div> : null}
            </li>;
          })}
          </ul>
        </div>)}
        {list.more ? <Button type="button" variant={rail ? "ghost" : "outline"} size={rail ? "xs" : "sm"} className={rail ? "px-2 text-muted-foreground" : undefined} disabled={loading} onClick={() => void list.loadMore()}>Load more conversations</Button> : null}
      </div>
    </section> : null}
    {!rail ? <AiHistoryThreadTools history={history} disabled={blocked} /> : null}
  </div>;
}

export function AiHistoryThreadTools({ history, disabled }: { history: AiConversationController; disabled: boolean }) {
  if (!history.hasMore && !history.conversation?.summary) return null;

  return <div>
    {history.hasMore ? <Button type="button" variant="ghost" size="xs" className="mt-1" disabled={disabled} onClick={() => void history.loadOlder()}>Load older messages</Button> : null}
    {history.conversation?.summary ? <details className="mt-2 text-xs text-muted-foreground"><summary className="cursor-pointer">Earlier conversation summary</summary><p className="my-2">Selected excerpts keep longer conversations within the AI&apos;s context limit. Check current CRM records before acting.</p><p data-no-translate className="max-h-32 overflow-auto whitespace-pre-wrap leading-5">{history.conversation.summary}</p></details> : null}
  </div>;
}
