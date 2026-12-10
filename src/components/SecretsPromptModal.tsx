"use client";

import React, { useEffect, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import {
  humanizeSecretKey,
  isReservedSecretKey,
  normalizeSecretKey,
  type WorkflowSecretSpec,
} from "@/lib/workflow-types";

export type SecretsModalReason = "ai" | "test" | "deploy" | "manage";

interface SecretsPromptModalProps {
  open: boolean;
  reason: SecretsModalReason;
  workflowName: string;
  requiredSecrets: WorkflowSecretSpec[];
  values: Record<string, string>;
  deployedEnvKeys: string[];
  onClose: () => void;
  onSave: (
    nextValues: Record<string, string>,
    addedSpecs?: WorkflowSecretSpec[],
  ) => void;
}

export function SecretsPromptModal({
  open,
  reason,
  workflowName,
  requiredSecrets,
  values,
  deployedEnvKeys,
  onClose,
  onSave,
}: SecretsPromptModalProps) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [customSpecs, setCustomSpecs] = useState<WorkflowSecretSpec[]>([]);
  const [showAddCustom, setShowAddCustom] = useState(false);
  const [newKeyName, setNewKeyName] = useState("");
  const [newKeyValue, setNewKeyValue] = useState("");
  const [newKeyError, setNewKeyError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDraft({ ...values });
    setRevealed({});
    setCustomSpecs([]);
    setShowAddCustom(requiredSecrets.length === 0);
    setNewKeyName("");
    setNewKeyValue("");
    setNewKeyError(null);
  }, [open, values, requiredSecrets.length]);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const knownKeys = new Set<string>(requiredSecrets.map((s) => s.key));
  const extraSessionSpecs: WorkflowSecretSpec[] = Object.keys(draft)
    .filter(
      (k) =>
        !knownKeys.has(k) &&
        !isReservedSecretKey(k) &&
        !customSpecs.some((c) => c.key === k),
    )
    .map((key) => ({
      key,
      label: humanizeSecretKey(key),
      description: `Available as {{secrets.${key}}} in any node.`,
      required: false,
      isSecret: true,
    }));

  const allSpecs: WorkflowSecretSpec[] = [
    ...requiredSecrets,
    ...customSpecs,
    ...extraSessionSpecs,
  ];

  const missingRequiredForAction = requiredSecrets.filter((s) => {
    if (!s.required) return false;
    const hasLocal = Boolean(draft[s.key]?.trim());
    if (reason === "deploy") {
      return !hasLocal && !deployedEnvKeys.includes(s.key);
    }
    return !hasLocal;
  });

  function handleAddCustomKey() {
    const raw = newKeyName.trim();
    if (!raw) {
      setNewKeyError("Enter a key name like TELEGRAM_BOT_TOKEN");
      return;
    }
    const key = normalizeSecretKey(raw);
    if (isReservedSecretKey(key)) {
      setNewKeyError(`"${key}" is reserved by Neon (injected automatically).`);
      return;
    }
    if (allSpecs.some((s) => s.key === key)) {
      setNewKeyError(`"${key}" is already listed above.`);
      return;
    }
    const spec: WorkflowSecretSpec = {
      key,
      label: humanizeSecretKey(key),
      description: `Use as {{secrets.${key}}} in HTTP headers, URLs, or bodies.`,
      required: false,
      isSecret: !/_ID$|_USERNAME$|_EMAIL$|_REGION$|_HOST$/.test(key),
    };
    setCustomSpecs((prev) => [...prev, spec]);
    if (newKeyValue.trim()) {
      setDraft((prev) => ({ ...prev, [key]: newKeyValue.trim() }));
    }
    setNewKeyName("");
    setNewKeyValue("");
    setNewKeyError(null);
    setShowAddCustom(false);
  }

  function handleRemoveExtraKey(key: string) {
    setCustomSpecs((prev) => prev.filter((c) => c.key !== key));
    setDraft((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function handleCopyTemplate(key: string) {
    navigator.clipboard.writeText(`{{secrets.${key}}}`);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1500);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned: Record<string, string> = {};
    for (const [k, v] of Object.entries(draft)) {
      const trimmed = v.trim();
      if (trimmed && !isReservedSecretKey(k)) {
        cleaned[normalizeSecretKey(k)] = trimmed;
      }
    }
    if (newKeyName.trim() && newKeyValue.trim()) {
      const key = normalizeSecretKey(newKeyName);
      if (!isReservedSecretKey(key)) {
        cleaned[key] = newKeyValue.trim();
      }
    }
    onSave(cleaned, customSpecs);
  }

  const titleByReason: Record<SecretsModalReason, string> = {
    ai: "API keys needed",
    test: "Add keys to run test",
    deploy: "Add keys before deploying",
    manage: "Workflow API keys",
  };

  const subtitleByReason: Record<SecretsModalReason, string> = {
    ai: `"${workflowName}" connects to external services. Add these keys to test and deploy.`,
    test: `Fill in the required keys to run a live test of "${workflowName}".`,
    deploy: `Injected securely as Neon Function env vars for "${workflowName}".`,
    manage: `Manage external tokens referenced via {{secrets.KEY_NAME}}.`,
  };

  const primaryCtaByReason: Record<SecretsModalReason, string> = {
    ai: "Save keys",
    test: "Save & run test",
    deploy: "Save & deploy",
    manage: "Save keys",
  };

  const firstEmptyKey = requiredSecrets.find(
    (s) => s.required && !draft[s.key]?.trim(),
  )?.key;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75  p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg rounded-none bg-[#F7F9FB] border border-[#C3CED6] shadow-[0_24px_80px_rgba(0,0,0,0.8)] overflow-hidden flex flex-col max-h-[85vh] animate-modal-in"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#C3CED6] flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="h-9 w-9 rounded-none bg-amber-500/12 ring-1 ring-amber-500/25 flex items-center justify-center shrink-0 mt-0.5">
              <KeyRound className="h-4 w-4 text-[#7A3412]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#101418]">
                {titleByReason[reason]}
              </h2>
              <p className="text-xs text-[#4A5C68] mt-0.5 leading-relaxed">
                {subtitleByReason[reason]}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-none text-[#4A5C68] hover:text-[#243038] hover:bg-[#DDE6EC] transition-colors cursor-pointer shrink-0"
            title="Close (Esc)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {allSpecs.length === 0 ? (
            <div className="text-center py-4 space-y-1">
              <p className="text-xs font-medium text-[#243038]">
                No external API keys required yet.
              </p>
              <p className="text-xs text-[#4A5C68]">
                Neon auto-injects <code className="text-[#243038]">DATABASE_URL</code>{" "}
                and AI Gateway credentials. Add custom keys below if needed.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {allSpecs.map((spec) => {
                const value = draft[spec.key] ?? "";
                const hasValue = value.trim().length > 0;
                const isDeployed = deployedEnvKeys.includes(spec.key);
                const isRequiredByWorkflow = knownKeys.has(spec.key);
                const isSecret = spec.isSecret !== false;
                const isShown = !isSecret || Boolean(revealed[spec.key]);

                return (
                  <div
                    key={spec.key}
                    className={`p-3.5 rounded-none border transition-colors space-y-2 ${
                      hasValue
                        ? "bg-[#E7EEF2] border-emerald-500/30"
                        : spec.required && isRequiredByWorkflow
                          ? "bg-[#E7EEF2] border-amber-500/30"
                          : "bg-[#E7EEF2] border-[#C3CED6]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`h-1.5 w-1.5 rounded-none shrink-0 ${
                            hasValue
                              ? "bg-emerald-400"
                              : isDeployed
                                ? "bg-sky-400"
                                : spec.required && isRequiredByWorkflow
                                  ? "bg-amber-400"
                                  : "bg-zinc-600"
                          }`}
                        />
                        <label
                          htmlFor={`secret-input-${spec.key}`}
                          className="text-xs font-semibold text-[#101418] truncate"
                        >
                          {spec.label}
                        </label>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleCopyTemplate(spec.key)}
                          title={`Copy {{secrets.${spec.key}}}`}
                          className="inline-flex items-center gap-1 text-xs font-mono px-2 py-0.5 rounded-none bg-[#E7EEF2] hover:bg-[#DDE6EC] text-[#4A5C68] hover:text-[#C2410C] border border-[#C3CED6] transition-colors cursor-pointer"
                        >
                          {copiedKey === spec.key ? (
                            <>
                              <Check className="h-2.5 w-2.5 text-[#C2410C]" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="h-2.5 w-2.5" />
                              {spec.key}
                            </>
                          )}
                        </button>
                        {!isRequiredByWorkflow && (
                          <button
                            type="button"
                            onClick={() => handleRemoveExtraKey(spec.key)}
                            className="p-1 rounded text-[#4A5C68] hover:text-[#9F1239] cursor-pointer"
                            title="Remove key"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    {(spec.description || spec.docsUrl) && (
                      <p className="text-xs text-[#4A5C68] leading-snug">
                        {spec.description}
                        {spec.docsUrl && (
                          <>
                            {" "}
                            <a
                              href={spec.docsUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-0.5 text-[#C2410C] hover:underline"
                            >
                              Get key
                              <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          </>
                        )}
                      </p>
                    )}

                    <div className="relative">
                      <input
                        id={`secret-input-${spec.key}`}
                        type={isShown ? "text" : "password"}
                        autoFocus={firstEmptyKey === spec.key}
                        autoComplete="off"
                        spellCheck={false}
                        value={value}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            [spec.key]: e.target.value,
                          }))
                        }
                        placeholder={
                          isDeployed && !hasValue
                            ? "Already set on Neon (enter to override or test)"
                            : spec.placeholder || `Paste ${spec.label}...`
                        }
                        className="w-full bg-[#F7F9FB] border border-[#C3CED6] focus:border-[#C2410C] focus:ring-2 focus:ring-[#C2410C]/20 focus:outline-none rounded-none px-3 py-2 pr-9 text-xs font-mono text-[#101418] placeholder:text-[#8FA3AE] transition-all"
                      />
                      {isSecret && (
                        <button
                          type="button"
                          onClick={() =>
                            setRevealed((prev) => ({
                              ...prev,
                              [spec.key]: !prev[spec.key],
                            }))
                          }
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#4A5C68] hover:text-[#243038] cursor-pointer"
                          title={isShown ? "Hide value" : "Show value"}
                        >
                          {isShown ? (
                            <EyeOff className="h-3.5 w-3.5" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Add Custom Key */}
          {showAddCustom ? (
            <div className="p-3.5 rounded-none bg-[#E7EEF2] border border-dashed border-[#C3CED6] space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#243038]">
                  Add custom key
                </span>
                {allSpecs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddCustom(false);
                      setNewKeyError(null);
                    }}
                    className="text-xs text-[#4A5C68] hover:text-[#243038] cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={newKeyName}
                  onChange={(e) => {
                    setNewKeyName(e.target.value);
                    setNewKeyError(null);
                  }}
                  placeholder="KEY_NAME"
                  className="bg-[#F7F9FB] border border-[#C3CED6] focus:border-[#C2410C] focus:outline-none rounded-none px-3 py-2 text-xs font-mono text-[#101418] placeholder:text-[#8FA3AE]"
                />
                <input
                  type="password"
                  value={newKeyValue}
                  onChange={(e) => setNewKeyValue(e.target.value)}
                  placeholder="Value..."
                  className="bg-[#F7F9FB] border border-[#C3CED6] focus:border-[#C2410C] focus:outline-none rounded-none px-3 py-2 text-xs font-mono text-[#101418] placeholder:text-[#8FA3AE]"
                />
              </div>
              {newKeyError && (
                <p className="text-xs text-[#9F1239]">{newKeyError}</p>
              )}
              <button
                type="button"
                onClick={handleAddCustomKey}
                className="inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-none bg-[#E7EEF2] hover:bg-[#DDE6EC] text-[#C2410C] border border-[#C3CED6] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Add key
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowAddCustom(true)}
              className="w-full py-2.5 rounded-none border border-dashed border-[#C3CED6] hover:border-[#C2410C] text-xs text-[#4A5C68] hover:text-[#C2410C] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Add another key
            </button>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#C3CED6] bg-[#F7F9FB]/50 space-y-3">
          <div className="flex items-center gap-1.5 text-xs text-[#4A5C68]">
            <Lock className="h-3 w-3 text-[#C2410C]/80 shrink-0" />
            <span>
              Kept in browser session memory only and injected as Neon Function env
              vars on deploy.
            </span>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-none bg-[#E7EEF2] hover:bg-[#DDE6EC] text-xs font-medium text-[#243038] transition-colors cursor-pointer"
            >
              {reason === "ai"
                ? "Skip for now"
                : reason === "manage"
                  ? "Close"
                  : "Cancel"}
            </button>
            <button
              type="submit"
              disabled={
                (reason === "test" || reason === "deploy") &&
                missingRequiredForAction.length > 0
              }
              className="px-4 py-2 rounded-none bg-[#C2410C] hover:bg-[#A8380B] disabled:opacity-45 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              {primaryCtaByReason[reason]}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
