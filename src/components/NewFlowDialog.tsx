"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, Plus, Sparkles, X } from "lucide-react";
import { PROMPT_TEMPLATES } from "./types";

interface NewFlowDialogProps {
  open: boolean;
  defaultName: string;
  aiReady: boolean;
  hasUnsavedChanges?: boolean;
  onClose: () => void;
  onStartBlank: (name: string) => void;
  onStartWithPrompt: (name: string, prompt: string) => void;
}

export function NewFlowDialog({
  open,
  defaultName,
  aiReady,
  hasUnsavedChanges = false,
  onClose,
  onStartBlank,
  onStartWithPrompt,
}: NewFlowDialogProps) {
  const [name, setName] = useState(defaultName);
  const [prompt, setPrompt] = useState("");

  // Reset the form each time the dialog opens
  useEffect(() => {
    if (open) {
      setName(defaultName);
      setPrompt("");
    }
  }, [open, defaultName]);

  // Escape to close
  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const trimmedPrompt = prompt.trim();
  const finalName = name.trim() || defaultName;

  function startWithPrompt(text: string) {
    onStartWithPrompt(finalName, text);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70  p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg max-h-[min(660px,92vh)] overflow-y-auto rounded-none bg-[#F7F9FB] border border-[#C3CED6] shadow-[0_24px_80px_rgba(0,0,0,0.8)] animate-modal-in">
        {/* Header */}
        <div className="p-5 pb-0 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="h-9 w-9 rounded-none bg-[#C2410C]/10 ring-1 ring-[#C2410C]/30 flex items-center justify-center shrink-0">
              <Sparkles className="h-4 w-4 text-[#C2410C]" />
            </div>
            <div className="min-w-0 pt-0.5">
              <h2 className="text-sm font-semibold text-[#101418]">New flow</h2>
              <p className="text-xs text-[#4A5C68] mt-1 leading-relaxed">
                Pick an example or describe your own — the flow appears
                instantly while Neon creates it.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="Close"
            className="p-1.5 rounded-none text-[#4A5C68] hover:text-[#243038] hover:bg-[#DDE6EC] transition-colors cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Flow name */}
        <div className="px-5 mt-4">
          <label
            htmlFor="new-flow-name"
            className="text-xs font-medium text-[#4A5C68]"
          >
            Flow name
          </label>
          <input
            id="new-flow-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            className="mt-1.5 w-full bg-[#F7F9FB] border border-[#C3CED6] focus:border-[#C2410C] focus:ring-2 focus:ring-[#C2410C]/20 rounded-none px-3 py-2 text-xs text-[#101418] focus:outline-none transition-colors"
          />
        </div>

        {hasUnsavedChanges && (
          <div className="mx-5 mt-3 rounded-none bg-amber-500/[0.08] border border-amber-500/20 px-2.5 py-2 text-xs text-[#7A3412] flex items-start gap-2">
            <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0 text-[#7A3412]" />
            <span className="leading-relaxed">
              Unsaved edits on the current canvas will be replaced when the new
              flow opens.
            </span>
          </div>
        )}

        {!aiReady && (
          <div className="mx-5 mt-3 rounded-none bg-amber-500/[0.08] border border-amber-500/20 px-2.5 py-2 text-xs text-[#7A3412] flex items-start gap-2">
            <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0 text-[#7A3412]" />
            <span className="leading-relaxed">
              Neon AI Gateway is unavailable on this branch — examples are
              disabled, but you can still start from scratch.
            </span>
          </div>
        )}

        {/* Example prompts */}
        <div className="px-5 mt-4">
          <p className="text-xs font-medium text-[#4A5C68]">
            Start from an example
          </p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {PROMPT_TEMPLATES.map((tpl) => (
              <button
                key={tpl.title}
                type="button"
                disabled={!aiReady}
                onClick={() => startWithPrompt(tpl.prompt)}
                className="text-left p-2.5 rounded-none bg-[#E7EEF2] hover:bg-[#DDE6EC] border border-[#C3CED6] hover:border-[#C2410C] disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer group"
              >
                <p className="text-xs font-medium text-[#243038] group-hover:text-[#101418] truncate">
                  {tpl.title}
                </p>
                <p className="text-xs text-[#4A5C68] mt-0.5 leading-snug line-clamp-2">
                  {tpl.summary}
                </p>
              </button>
            ))}
          </div>
        </div>

        {/* Custom prompt */}
        <div className="px-5 mt-4">
          <p className="text-xs font-medium text-[#4A5C68]">
            Or describe your own automation
          </p>
          <div className="mt-2 min-w-0 rounded-none bg-[#F7F9FB] border border-[#C3CED6] focus-within:border-[#C2410C] focus-within:ring-2 focus-within:ring-[#C2410C]/20 transition-all">
            <textarea
              rows={2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              disabled={!aiReady}
              placeholder={
                aiReady
                  ? "e.g. Each morning, fetch open pull requests and send me a short Slack summary…"
                  : "AI Gateway unavailable…"
              }
              className="block w-full max-h-40 resize-none overflow-x-hidden overflow-y-auto break-words bg-transparent px-3.5 pt-3 pb-1.5 text-base leading-relaxed text-[#101418] placeholder:text-[#8FA3AE] focus:outline-none disabled:opacity-50 [field-sizing:content] [overflow-wrap:anywhere]"
            />
            <div className="px-2.5 pb-2.5 flex items-center justify-end">
              <button
                type="button"
                disabled={!aiReady || !trimmedPrompt}
                onClick={() => startWithPrompt(trimmedPrompt)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-none bg-[#C2410C] hover:bg-[#A8380B] disabled:opacity-35 disabled:cursor-not-allowed text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Build with AI
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-4 mt-4 border-t border-[#C3CED6] flex items-center justify-between gap-3 bg-[#E7EEF2]">
          <button
            type="button"
            onClick={() => onStartBlank(finalName)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-none bg-[#E7EEF2] hover:bg-[#DDE6EC] border border-[#C3CED6] text-xs font-medium text-[#243038] transition-colors cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Start from scratch
          </button>
          <p className="text-xs text-[#3A4C58]">Esc to close</p>
        </div>
      </div>
    </div>
  );
}
