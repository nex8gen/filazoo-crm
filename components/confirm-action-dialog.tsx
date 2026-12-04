"use client";
import { NotificationToast } from "@/components/ui/notification-toast";


import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function ConfirmActionDialog({ open, onOpenChange, title, description, confirmLabel = "Delete", pendingLabel = "Deleting…", onConfirm }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel?: string;
  pendingLabel?: string;
  onConfirm: () => Promise<void>;
}) {
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function confirm() {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to complete this action. Please retry.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return <Dialog open={open} onOpenChange={(value) => { if (!busy.current) { setError(""); onOpenChange(value); } }}>
    <DialogContent showCloseButton={!pending}>
      <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
      {error ? <NotificationToast>{error}</NotificationToast> : null}
      <DialogFooter><Button type="button" variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>Cancel</Button><Button type="button" variant="destructive" disabled={pending} onClick={() => void confirm()}>{pending ? pendingLabel : confirmLabel}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
