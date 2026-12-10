"use client";

import React, { useEffect } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  destructive = false,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) onCancel();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70  p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div className="w-full max-w-sm rounded-none bg-[#F7F9FB] border border-[#C3CED6] shadow-[0_24px_80px_rgba(0,0,0,0.8)] overflow-hidden animate-modal-in">
        <div className="p-5 flex items-start gap-3.5">
          <div
            className={`h-9 w-9 rounded-none flex items-center justify-center shrink-0 ${
              destructive
                ? "bg-amber-500/12 ring-1 ring-amber-500/25"
                : "bg-[#C2410C]/10 ring-1 ring-[#C2410C]/30"
            }`}
          >
            <AlertTriangle
              className={`h-4 w-4 ${destructive ? "text-[#7A3412]" : "text-[#C2410C]"}`}
            />
          </div>
          <div className="min-w-0 pt-0.5">
            <h2 className="text-sm font-semibold text-[#101418]">{title}</h2>
            <p className="text-xs text-[#4A5C68] mt-1 leading-relaxed">{message}</p>
          </div>
        </div>
        <div className="px-5 pb-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="px-3.5 py-2 rounded-none bg-[#E7EEF2] hover:bg-[#DDE6EC] disabled:opacity-50 text-xs font-medium text-[#243038] transition-colors cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-none text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
              destructive
                ? "bg-rose-500 hover:bg-rose-400 text-white"
                : "bg-[#C2410C] hover:bg-[#A8380B] text-white"
            }`}
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
