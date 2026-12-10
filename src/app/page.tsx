"use client";

import React, { useCallback, useEffect, useState } from "react";
import type { WorkflowRecord } from "@/lib/workflow-types";
import { LandingPage } from "@/components/landing/LandingPage";
import { StudioWorkspace } from "@/components/StudioWorkspace";
import type { NeonSession } from "@/components/types";

const SESSION_KEY_STORAGE = "noderunner_api_key_session";

export default function HomePage() {
  const [session, setSession] = useState<NeonSession | null>(null);
  const [initialWorkflows, setInitialWorkflows] = useState<WorkflowRecord[]>([]);
  const [savedKey, setSavedKey] = useState<string>("");
  const [demo, setDemo] = useState(false);
  const [focusKey, setFocusKey] = useState(false);
  const handleFocusKeyHandled = useCallback(() => setFocusKey(false), []);

  useEffect(() => {
    try {
      const existing = window.sessionStorage.getItem(SESSION_KEY_STORAGE);
      if (existing) setSavedKey(existing);
    } catch {
      // sessionStorage unavailable
    }
  }, []);

  function handleConnected(newSession: NeonSession, workflows: WorkflowRecord[]) {
    try {
      window.sessionStorage.setItem(SESSION_KEY_STORAGE, newSession.apiKey);
    } catch {
      // ignore
    }
    setSavedKey(newSession.apiKey);
    setInitialWorkflows(workflows);
    setDemo(false);
    setFocusKey(false);
    setSession(newSession);
  }

  function handleDisconnect() {
    try {
      window.sessionStorage.removeItem(SESSION_KEY_STORAGE);
      for (let i = window.sessionStorage.length - 1; i >= 0; i--) {
        const key = window.sessionStorage.key(i);
        if (key && key.startsWith("noderunner_secrets_")) {
          window.sessionStorage.removeItem(key);
        }
      }
    } catch {
      // ignore
    }
    setSavedKey("");
    setInitialWorkflows([]);
    setSession(null);
  }

  function handleSwitchProject() {
    setSession(null);
  }

  if (!session && demo) {
    return (
      <StudioWorkspace
        demoMode
        initialWorkflows={[]}
        onDisconnect={() => setDemo(false)}
        onSwitchProject={() => {
          setFocusKey(true);
          setDemo(false);
        }}
        onRequestConnect={() => {
          setFocusKey(true);
          setDemo(false);
        }}
      />
    );
  }

  if (!session) {
    return (
      <LandingPage
        initialApiKey={savedKey}
        onConnected={handleConnected}
        onOpenDemo={() => setDemo(true)}
        focusKey={focusKey}
        onFocusKeyHandled={handleFocusKeyHandled}
      />
    );
  }

  return (
    <StudioWorkspace
      session={session}
      initialWorkflows={initialWorkflows}
      onDisconnect={handleDisconnect}
      onSwitchProject={handleSwitchProject}
    />
  );
}
