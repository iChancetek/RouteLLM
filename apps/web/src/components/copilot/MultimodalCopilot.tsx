"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  Check,
  Copy,
  Database,
  ExternalLink,
  Globe,
  ImagePlus,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  PhoneOff,
  Play,
  RefreshCw,
  Send,
  Share2,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { RouteLLMLogo, RouteLLMMark } from "@/components/RouteLLMLogo";
import { CopilotMarkdown } from "@/components/copilot/CopilotMarkdown";
import {
  ScreenBlankCheckpoint,
  buildVoiceResumeInstructions,
  computeRemainingSpokenText,
  loadCopilotHistory,
  loadScreenBlankCheckpoint,
  saveCopilotHistory,
  saveScreenBlankCheckpoint,
} from "@/lib/copilot/continuity";

interface CopilotSource {
  id: string;
  title: string;
  url: string;
  domain: string;
  sourceType: "catalog" | "firestore_vector" | "live_web" | "live_telemetry";
  snippet?: string;
}

interface CopilotAgentBadge {
  id: string;
  name: string;
  shortLabel: string;
}

interface CopilotMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  source: "chat" | "voice" | "vision";
  imagePreview?: string;
  agents?: CopilotAgentBadge[];
  sources?: CopilotSource[];
  usedWebSearch?: boolean;
  usedFirestoreVector?: boolean;
  usedLiveTelemetry?: boolean;
}

interface AttachedImage {
  dataUri: string;
  fileName: string;
  sizeKb: number;
}

interface MultimodalCopilotProps {
  embedded?: boolean;
}

const VOICES = [
  { id: "marin", label: "Marin" },
  { id: "cedar", label: "Cedar" },
  { id: "alloy", label: "Alloy" },
  { id: "coral", label: "Coral" },
  { id: "sage", label: "Sage" },
  { id: "nova", label: "Nova" },
  { id: "shimmer", label: "Shimmer" },
  { id: "verse", label: "Verse" },
] as const;

const VOICE_PROFILES = [
  { id: "realtime_voice_primary", label: "Realtime 2.1 Mini" },
  { id: "realtime_voice_full", label: "Realtime 2.1 Pro" },
  { id: "gpt_live_voice", label: "GPT-Live 1.1" },
] as const;

const QUICK_PROMPTS = [
  "Summarize my live apps, metrics, costs, and active models right now",
  "What is the Load Balancer doing and are any endpoints bypassed?",
  "Which models is Auto Mode choosing to save cost and tokens?",
  "Explain RouteLLM's 4-stage routing flow and 4 strategies",
];

const INITIAL_WELCOME_MESSAGE: CopilotMessage = {
  id: "welcome-static",
  role: "assistant",
  source: "chat",
  content:
    "Hi — I'm **RouteLLM AI Copilot**. I have real-time awareness of your active workspace's **apps, metrics, costs, tokens, Load Balancer pool, circuit breakers, Auto Mode model selections, and API keys**, plus full knowledge of RouteLLM's 4-stage routing engine, 15+ providers, Firebase + Firestore Vector Search architecture, and SDKs. Ask me anything or switch to **Live Voice**.",
};

/**
 * Client-side canvas compression for mobile/desktop images (up to 25 MB raw,
 * including iPhone Retina PNGs, Safari-decoded HEIC, and empty-MIME Android files).
 * Scales longest edge <= 1600px and exports crisp image/jpeg at 0.85 quality (~150-450 KB).
 */
async function compressImageToDataUri(file: File): Promise<AttachedImage> {
  const MAX_RAW = 25 * 1024 * 1024;
  if (file.size > MAX_RAW) {
    throw new Error("Image exceeds 25 MB raw upload limit.");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error("Could not decode image. Please select a PNG, JPEG, WEBP, or GIF."));
      el.src = objectUrl;
    });

    const maxEdge = 1600;
    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;
    if (width > maxEdge || height > maxEdge) {
      const scale = maxEdge / Math.max(width, height);
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable for image compression.");
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const dataUri = canvas.toDataURL("image/jpeg", 0.85);
    const base64Part = dataUri.split(",")[1] || "";
    const byteLength = Math.round((base64Part.length * 3) / 4);
    if (byteLength > 8 * 1024 * 1024) {
      throw new Error("Compressed image still exceeds 8 MB limit.");
    }

    return {
      dataUri,
      fileName: file.name || "screenshot.jpg",
      sizeKb: Math.max(1, Math.round(byteLength / 1024)),
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function MultimodalCopilot({ embedded = false }: MultimodalCopilotProps) {
  const pathname = usePathname();
  const { user, activeTenantId, activeMembership, getIdToken } = useAuthTenant();
  const [mounted, setMounted] = useState(false);
  const [isOpen, setIsOpen] = useState(embedded);
  const [activeTab, setActiveTab] = useState<"chat" | "voice">("chat");

  // Chat & Vision state (deterministic SSR init — zero hydration mismatch)
  const [messages, setMessages] = useState<CopilotMessage[]>([INITIAL_WELCOME_MESSAGE]);
  const [inputText, setInputText] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [statusLine, setStatusLine] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [attachedImage, setAttachedImage] = useState<AttachedImage | null>(null);
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [sharedFeedback, setSharedFeedback] = useState(false);
  const [playingTtsId, setPlayingTtsId] = useState<string | null>(null);
  const [recordingDictation, setRecordingDictation] = useState(false);
  const [transcribing, setTranscribing] = useState(false);

  // WebRTC Live Voice state
  const [voice, setVoice] = useState<string>("marin");
  const [voiceProfile, setVoiceProfile] = useState<string>("realtime_voice_primary");
  const [voiceStatus, setVoiceStatus] = useState<
    "idle" | "connecting" | "connected" | "speaking" | "listening" | "error"
  >("idle");
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [voiceLevel, setVoiceLevel] = useState(0);
  const [activeVoiceTool, setActiveVoiceTool] = useState<string | null>(null);
  const [resumeBanner, setResumeBanner] = useState<string | null>(null);
  const [pendingManualResume, setPendingManualResume] = useState<ScreenBlankCheckpoint | null>(null);

  // Refs for atomic locks, anti-echo gating, Vision bridge, Screen-Blank recovery & cleanup
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);
  const ttsMetaRef = useRef<{ messageId: string; text: string } | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dataChannelRef = useRef<RTCDataChannel | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const levelRafRef = useRef<number | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  const voiceStartingRef = useRef(false);
  const voiceSessionSeqRef = useRef(0);
  const greetingSentSeqRef = useRef(0);
  const greetingMicGateRef = useRef(false);
  const greetingSafetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenVoiceItemIdsRef = useRef<Set<string>>(new Set());
  const voiceMutedRef = useRef(false);
  const voiceStatusRef = useRef(voiceStatus);
  const playingTtsIdRef = useRef<string | null>(playingTtsId);
  const userEndedVoiceRef = useRef(false);
  const inProgressAssistantTranscriptRef = useRef("");
  const screenBlankCheckpointRef = useRef<ScreenBlankCheckpoint | null>(null);
  const resumeInFlightRef = useRef(false);
  const attachedImageRef = useRef<AttachedImage | null>(null);
  const messagesRef = useRef<CopilotMessage[]>(messages);
  const autoSpeakRef = useRef(false);
  const voiceRef = useRef(voice);
  const voiceProfileRef = useRef(voiceProfile);
  const msgCounterRef = useRef(1);
  const userRef = useRef(user);
  const activeTenantIdRef = useRef(activeTenantId);
  const getIdTokenRef = useRef(getIdToken);

  useEffect(() => {
    userRef.current = user;
    activeTenantIdRef.current = activeTenantId;
    getIdTokenRef.current = getIdToken;
  }, [user, activeTenantId, getIdToken]);

  const buildCopilotAuthHeaders = useCallback(async () => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const tid = activeTenantIdRef.current;
    if (userRef.current && tid) {
      try {
        const token = await getIdTokenRef.current();
        if (token) {
          headers.Authorization = `Bearer ${token}`;
          headers["X-Tenant-Id"] = tid;
        }
      } catch {
        // Gracefully continue in unauthenticated platform knowledge mode
      }
    }
    return { headers, tenantId: tid };
  }, []);

  useEffect(() => {
    messagesRef.current = messages;
    if (mounted) {
      saveCopilotHistory(messages);
    }
  }, [messages, mounted]);

  useEffect(() => {
    attachedImageRef.current = attachedImage;
  }, [attachedImage]);

  useEffect(() => {
    autoSpeakRef.current = autoSpeak;
  }, [autoSpeak]);

  useEffect(() => {
    voiceRef.current = voice;
  }, [voice]);

  useEffect(() => {
    voiceProfileRef.current = voiceProfile;
  }, [voiceProfile]);

  useEffect(() => {
    voiceMutedRef.current = voiceMuted;
  }, [voiceMuted]);

  useEffect(() => {
    voiceStatusRef.current = voiceStatus;
  }, [voiceStatus]);

  useEffect(() => {
    playingTtsIdRef.current = playingTtsId;
  }, [playingTtsId]);

  // Screen Wake Lock helpers (keeps screen awake while Copilot is actively talking)
  const acquireWakeLock = useCallback(async () => {
    if (typeof navigator === "undefined" || document.visibilityState !== "visible") return;
    const navWithWakeLock = navigator as Navigator & {
      wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
    };
    if (!navWithWakeLock.wakeLock || wakeLockRef.current) return;
    try {
      wakeLockRef.current = await navWithWakeLock.wakeLock.request("screen");
    } catch {
      // Unsupported browser or low-battery mode — recovery handler still handles blanking
    }
  }, []);

  const releaseWakeLock = useCallback(() => {
    const wl = wakeLockRef.current;
    wakeLockRef.current = null;
    if (wl) {
      void wl.release().catch(() => undefined);
    }
  }, []);

  const buildCurrentCheckpoint = useCallback(
    (mode: "voice" | "tts"): ScreenBlankCheckpoint => {
      const msgs = messagesRef.current;
      let lastUserPrompt = "";
      let lastCompletedAssistant = "";
      for (let i = msgs.length - 1; i >= 0; i--) {
        const m = msgs[i];
        if (!lastUserPrompt && m.role === "user") lastUserPrompt = m.content;
        if (!lastCompletedAssistant && m.role === "assistant" && m.id !== "welcome-static") {
          lastCompletedAssistant = m.content;
        }
        if (lastUserPrompt && lastCompletedAssistant) break;
      }

      const audioEl = ttsAudioRef.current;
      const ttsMeta = ttsMetaRef.current;

      return {
        interruptedAt: Date.now(),
        mode,
        wasSpeaking:
          mode === "tts"
            ? Boolean(playingTtsIdRef.current)
            : voiceStatusRef.current === "speaking" ||
              inProgressAssistantTranscriptRef.current.trim().length > 0,
        partialAssistantSpoken: inProgressAssistantTranscriptRef.current.trim(),
        lastCompletedAssistant,
        lastUserPrompt,
        voice: voiceRef.current,
        voiceProfile: voiceProfileRef.current,
        ttsMessageId: mode === "tts" ? (ttsMeta?.messageId ?? playingTtsIdRef.current ?? undefined) : undefined,
        ttsText: mode === "tts" ? ttsMeta?.text : undefined,
        ttsCurrentTimeSec: mode === "tts" && audioEl ? audioEl.currentTime : undefined,
        ttsDurationSec:
          mode === "tts" && audioEl && Number.isFinite(audioEl.duration)
            ? audioEl.duration
            : undefined,
      };
    },
    []
  );

  const nextId = (prefix: string) => {
    msgCounterRef.current += 1;
    return `${prefix}-${msgCounterRef.current}`;
  };

  // Auto-scroll chat transcript
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, statusLine]);

  // Ungate local microphone cleanly after initial welcome greeting finishes
  const ungateGreetingMic = useCallback(() => {
    if (greetingSafetyTimerRef.current) {
      clearTimeout(greetingSafetyTimerRef.current);
      greetingSafetyTimerRef.current = null;
    }
    if (greetingMicGateRef.current) {
      greetingMicGateRef.current = false;
      const stream = localStreamRef.current;
      if (stream && !voiceMutedRef.current) {
        for (const track of stream.getAudioTracks()) {
          track.enabled = true;
        }
      }
    }
  }, []);

  const stopLiveVoice = useCallback(
    (opts?: { intentional?: boolean }) => {
      const intentional = opts?.intentional ?? true;
      if (intentional) {
        userEndedVoiceRef.current = true;
        screenBlankCheckpointRef.current = null;
        saveScreenBlankCheckpoint(null);
        setPendingManualResume(null);
        setResumeBanner(null);
      }

      voiceSessionSeqRef.current += 1;
      voiceStartingRef.current = false;
      ungateGreetingMic();
      releaseWakeLock();
      setActiveVoiceTool(null);
      inProgressAssistantTranscriptRef.current = "";

      if (levelRafRef.current !== null) {
        cancelAnimationFrame(levelRafRef.current);
        levelRafRef.current = null;
      }
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => undefined);
        audioCtxRef.current = null;
      }
      if (dataChannelRef.current) {
        try {
          dataChannelRef.current.close();
        } catch {
          // ignore
        }
        dataChannelRef.current = null;
      }
      if (pcRef.current) {
        try {
          pcRef.current.close();
        } catch {
          // ignore
        }
        pcRef.current = null;
      }
      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getTracks()) {
          track.stop();
        }
        localStreamRef.current = null;
      }
      if (remoteAudioRef.current) {
        remoteAudioRef.current.srcObject = null;
      }
      setVoiceLevel(0);
      setVoiceMuted(false);
      setVoiceStatus("idle");
    },
    [releaseWakeLock, ungateGreetingMic]
  );

  // Clean up WebRTC & TTS audio on unmount
  useEffect(() => {
    return () => {
      stopLiveVoice({ intentional: false });
      if (ttsAudioRef.current) {
        ttsAudioRef.current.pause();
        ttsAudioRef.current = null;
      }
      ttsMetaRef.current = null;
    };
  }, [stopLiveVoice]);

  // Play TTS via POST /api/copilot/tts (with Screen Wake Lock & screen-blank position tracking)
  const speakText = useCallback(
    async (messageId: string, text: string, opts?: { forceStart?: boolean }) => {
      if (ttsAudioRef.current) {
        ttsAudioRef.current.pause();
        ttsAudioRef.current = null;
      }
      if (!opts?.forceStart && playingTtsIdRef.current === messageId) {
        ttsMetaRef.current = null;
        setPlayingTtsId(null);
        releaseWakeLock();
        saveScreenBlankCheckpoint(null);
        return;
      }
      ttsMetaRef.current = { messageId, text };
      setPlayingTtsId(messageId);
      void acquireWakeLock();
      try {
        const ttsHeaders: Record<string, string> = { "Content-Type": "application/json" };
        if (activeTenantIdRef.current) {
          ttsHeaders["X-Tenant-Id"] = activeTenantIdRef.current;
        }
        const res = await fetch("/api/copilot/tts", {
          method: "POST",
          headers: ttsHeaders,
          body: JSON.stringify({ text, voice: voiceRef.current }),
        });
        if (!res.ok) {
          throw new Error("Unable to synthesize audio.");
        }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        ttsAudioRef.current = audio;
        audio.onended = () => {
          URL.revokeObjectURL(url);
          ttsMetaRef.current = null;
          setPlayingTtsId((cur) => (cur === messageId ? null : cur));
          if (voiceStatusRef.current === "idle") {
            releaseWakeLock();
          }
          saveScreenBlankCheckpoint(null);
        };
        audio.onerror = () => {
          URL.revokeObjectURL(url);
          ttsMetaRef.current = null;
          setPlayingTtsId(null);
          releaseWakeLock();
        };
        await audio.play();
      } catch (err) {
        setPlayingTtsId(null);
        releaseWakeLock();
        setErrorBanner(err instanceof Error ? err.message : "Audio playback failed.");
      }
    },
    [acquireWakeLock, releaseWakeLock]
  );

  // Send Chat / Vision request via SSE stream to POST /api/copilot/chat
  const sendChatMessage = useCallback(
    async (
      promptText: string,
      opts?: {
        imageOverride?: AttachedImage | null;
        bridgeToActiveVoice?: boolean;
        source?: "chat" | "vision";
      }
    ): Promise<string> => {
      const img = opts?.imageOverride !== undefined ? opts.imageOverride : attachedImageRef.current;
      const trimmed = promptText.trim();
      if (!trimmed && !img) return "";

      setErrorBanner(null);
      setStreaming(true);
      setStatusLine(img ? "Inspecting image at high detail..." : "Connecting to Copilot Supervisor...");

      const userMsgId = nextId("usr");
      const assistantMsgId = nextId("asst");

      const displayPrompt = trimmed || "Analyze this uploaded screenshot / diagram for RouteLLM.";
      const historyPayload = messagesRef.current.slice(-14).map((m) => ({
        role: m.role,
        content: m.content,
        source: m.source,
      }));

      setMessages((prev) => [
        ...prev,
        {
          id: userMsgId,
          role: "user",
          content: displayPrompt,
          source: img ? "vision" : opts?.source ?? "chat",
          imagePreview: img?.dataUri,
        },
        {
          id: assistantMsgId,
          role: "assistant",
          content: "",
          source: img ? "vision" : "chat",
        },
      ]);

      setInputText("");
      if (opts?.imageOverride === undefined) {
        setAttachedImage(null);
        attachedImageRef.current = null;
      }

      let finalAnswer = "";

      try {
        const { headers, tenantId } = await buildCopilotAuthHeaders();
        const res = await fetch("/api/copilot/chat", {
          method: "POST",
          headers,
          body: JSON.stringify({
            message: displayPrompt,
            history: historyPayload,
            imageDataUri: img?.dataUri ?? null,
            pageContext: pathname || "/",
            tenantId,
            stream: true,
          }),
        });

        if (!res.ok) {
          let errMsg = `Copilot error (${res.status})`;
          try {
            const j = (await res.json()) as { error?: string };
            if (j.error) errMsg = j.error;
          } catch {
            // ignore
          }
          throw new Error(errMsg);
        }

        if (!res.body) throw new Error("Empty SSE stream from Copilot.");

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split("\n\n");
          buffer = blocks.pop() ?? "";

          for (const block of blocks) {
            const dataLine = block
              .split("\n")
              .find((l) => l.startsWith("data:"));
            if (!dataLine) continue;
            const jsonStr = dataLine.slice(5).trim();
            if (!jsonStr) continue;

            const ev = JSON.parse(jsonStr) as {
              type: string;
              message?: string;
              text?: string;
              fullText?: string;
              agents?: CopilotAgentBadge[];
              sources?: CopilotSource[];
              usedWebSearch?: boolean;
              usedFirestoreVector?: boolean;
              usedLiveTelemetry?: boolean;
            };

            if (ev.type === "status" && ev.message) {
              setStatusLine(ev.message);
            } else if (ev.type === "agents" && ev.agents) {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId ? { ...m, agents: ev.agents } : m
                )
              );
            } else if (ev.type === "sources" && ev.sources) {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? {
                        ...m,
                        sources: ev.sources,
                        usedWebSearch: ev.usedWebSearch,
                        usedFirestoreVector: ev.usedFirestoreVector,
                        usedLiveTelemetry: ev.usedLiveTelemetry,
                      }
                    : m
                )
              );
            } else if (ev.type === "delta" && typeof ev.text === "string") {
              finalAnswer += ev.text;
              const snap = finalAnswer;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId ? { ...m, content: snap } : m
                )
              );
            } else if (ev.type === "done") {
              finalAnswer = ev.fullText || finalAnswer;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? {
                        ...m,
                        content: finalAnswer,
                        sources: ev.sources ?? m.sources,
                        usedWebSearch: ev.usedWebSearch ?? m.usedWebSearch,
                        usedFirestoreVector: ev.usedFirestoreVector ?? m.usedFirestoreVector,
                        usedLiveTelemetry: ev.usedLiveTelemetry ?? m.usedLiveTelemetry,
                      }
                    : m
                )
              );
            } else if (ev.type === "error") {
              throw new Error(ev.message || "Copilot stream error.");
            }
          }
        }

        // Live Voice <-> Vision Bridge: inject Vision diagnosis into active WebRTC session
        const dc = dataChannelRef.current;
        if (opts?.bridgeToActiveVoice && dc && dc.readyState === "open" && finalAnswer) {
          ungateGreetingMic();
          dc.send(JSON.stringify({ type: "response.cancel" }));
          dc.send(JSON.stringify({ type: "output_audio_buffer.clear" }));
          dc.send(
            JSON.stringify({
              type: "conversation.item.create",
              item: {
                type: "message",
                role: "user",
                content: [
                  {
                    type: "input_text",
                    text: `[Vision Analysis of Visitor's Uploaded Image]: ${finalAnswer.slice(
                      0,
                      2200
                    )}\n\nPlease immediately summarize the most important visual findings and actionable next steps aloud concisely.`,
                  },
                ],
              },
            })
          );
          dc.send(JSON.stringify({ type: "response.create" }));
        } else if (autoSpeakRef.current && finalAnswer && (!dc || dc.readyState !== "open")) {
          void speakText(assistantMsgId, finalAnswer);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Unable to reach Copilot.";
        setErrorBanner(msg);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId && !m.content
              ? { ...m, content: `Sorry, I encountered an error: ${msg}` }
              : m
          )
        );
      } finally {
        setStreaming(false);
        setStatusLine(null);
      }

      return finalAnswer;
    },
    [buildCopilotAuthHeaders, pathname, speakText, ungateGreetingMic]
  );

  // Execute Realtime server-delegated tool calls via POST /api/copilot/realtime/tool
  const handleRealtimeFunctionCall = useCallback(
    async (callId: string, name: string, rawArgs: string) => {
      const dc = dataChannelRef.current;
      if (!dc || dc.readyState !== "open") return;
      setActiveVoiceTool(name);

      try {
        const { headers, tenantId } = await buildCopilotAuthHeaders();
        const res = await fetch("/api/copilot/realtime/tool", {
          method: "POST",
          headers,
          body: JSON.stringify({ name, arguments: rawArgs, tenantId }),
        });
        const data = (await res.json()) as {
          summary?: string;
          sources?: CopilotSource[];
          agentsUsed?: string[];
          usedWebSearch?: boolean;
          error?: string;
        };

        if (dc.readyState !== "open") return;
        dc.send(
          JSON.stringify({
            type: "conversation.item.create",
            item: {
              type: "function_call_output",
              call_id: callId,
              output: JSON.stringify({
                summary: data.summary || data.error || "No additional context found.",
                sourcesCount: data.sources?.length ?? 0,
                usedWebSearch: Boolean(data.usedWebSearch),
              }),
            },
          })
        );
        dc.send(JSON.stringify({ type: "response.create" }));
      } catch (err) {
        if (dc.readyState === "open") {
          dc.send(
            JSON.stringify({
              type: "conversation.item.create",
              item: {
                type: "function_call_output",
                call_id: callId,
                output: JSON.stringify({
                  error: err instanceof Error ? err.message : "Tool execution failed.",
                }),
              },
            })
          );
          dc.send(JSON.stringify({ type: "response.create" }));
        }
      } finally {
        setActiveVoiceTool(null);
      }
    },
    [buildCopilotAuthHeaders]
  );

  // Full-Duplex WebRTC Live Voice Connection with Single-Greeting, Anti-Echo & Screen-Blank Resume
  const startLiveVoice = useCallback(
    async (opts?: { resumeCheckpoint?: ScreenBlankCheckpoint | null }) => {
      if (voiceStartingRef.current) return;
      if (pcRef.current && dataChannelRef.current?.readyState === "open") return;

      const resumeCp = opts?.resumeCheckpoint ?? null;
      userEndedVoiceRef.current = false;
      voiceStartingRef.current = true;
      const seq = voiceSessionSeqRef.current + 1;
      voiceSessionSeqRef.current = seq;
      setErrorBanner(null);
      setPendingManualResume(null);
      setVoiceStatus("connecting");
      if (resumeCp) {
        setResumeBanner("Reconnecting Live Voice and picking up right where we left off...");
      }

      try {
        // 1. Acquire local mic with browser echo cancellation & noise suppression
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (voiceSessionSeqRef.current !== seq) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        localStreamRef.current = stream;
        void acquireWakeLock();

        // Temporarily gate local mic during initial greeting or resume pick-up (anti-echo!)
        greetingMicGateRef.current = true;
        for (const track of stream.getAudioTracks()) {
          track.enabled = false;
        }

        // 2. Mint short-lived ephemeral Realtime client secret (ek_...)
        const { headers: sessionHeaders, tenantId: sessionTenantId } =
          await buildCopilotAuthHeaders();
        const sessRes = await fetch("/api/copilot/realtime/session", {
          method: "POST",
          headers: sessionHeaders,
          body: JSON.stringify({
            voice: resumeCp?.voice || voiceRef.current,
            profile: resumeCp?.voiceProfile || voiceProfileRef.current,
            pageContext: pathname || "/",
            tenantId: sessionTenantId,
          }),
        });
        const sessJson = (await sessRes.json()) as {
          clientSecret?: string;
          webrtcUrl?: string;
          model?: string;
          error?: string;
        };
        if (!sessRes.ok || !sessJson.clientSecret || !sessJson.webrtcUrl) {
          throw new Error(sessJson.error || "Failed to mint Realtime voice session.");
        }
        if (voiceSessionSeqRef.current !== seq) return;

        // 3. Create RTCPeerConnection + DataChannel 'oai-events'
        const pc = new RTCPeerConnection();
        pcRef.current = pc;

        stream.getTracks().forEach((track) => pc.addTrack(track, stream));

        pc.ontrack = (event) => {
          const remoteStream = event.streams[0];
          if (remoteAudioRef.current && remoteStream) {
            remoteAudioRef.current.srcObject = remoteStream;
            void remoteAudioRef.current.play().catch(() => undefined);
          }

          // Reactive Web Audio API AnalyserNode RMS level meter for the Voice Orb
          try {
            const AudioCtx =
              window.AudioContext ||
              (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
            const actx = new AudioCtx();
            audioCtxRef.current = actx;
            const sourceNode = actx.createMediaStreamSource(remoteStream);
            const analyser = actx.createAnalyser();
            analyser.fftSize = 256;
            sourceNode.connect(analyser);
            const dataArr = new Uint8Array(analyser.frequencyBinCount);

            const tick = () => {
              if (voiceSessionSeqRef.current !== seq) return;
              analyser.getByteTimeDomainData(dataArr);
              let sumSq = 0;
              for (let i = 0; i < dataArr.length; i++) {
                const norm = (dataArr[i] - 128) / 128;
                sumSq += norm * norm;
              }
              const rms = Math.sqrt(sumSq / dataArr.length);
              setVoiceLevel(Math.min(1, rms * 4.5));
              levelRafRef.current = requestAnimationFrame(tick);
            };
            levelRafRef.current = requestAnimationFrame(tick);
          } catch {
            // Ignore audio analyser errors on restricted mobile browsers
          }
        };

        pc.onconnectionstatechange = () => {
          if (voiceSessionSeqRef.current !== seq) return;
          if (
            (pc.connectionState === "disconnected" ||
              pc.connectionState === "failed" ||
              pc.connectionState === "closed") &&
            !userEndedVoiceRef.current
          ) {
            // Preserve interruption checkpoint if OS dropped WebRTC while screen was blanked
            if (!screenBlankCheckpointRef.current) {
              const cp = buildCurrentCheckpoint("voice");
              screenBlankCheckpointRef.current = cp;
              saveScreenBlankCheckpoint(cp);
            }
          }
        };

        const dc = pc.createDataChannel("oai-events");
        dataChannelRef.current = dc;

        dc.onopen = () => {
          if (voiceSessionSeqRef.current !== seq) return;
          setVoiceStatus("connected");

          // Mandatory single-greeting / resume-continuation lock + buffer flush + safety timer
          if (greetingSentSeqRef.current !== seq) {
            greetingSentSeqRef.current = seq;
            dc.send(JSON.stringify({ type: "input_audio_buffer.clear" }));

            if (resumeCp) {
              // Hydrate recent conversation memory into the reconnected WebRTC session
              const recentTurns = messagesRef.current
                .filter((m) => m.id !== "welcome-static" && m.content.trim().length > 0)
                .slice(-6);
              for (const turn of recentTurns) {
                dc.send(
                  JSON.stringify({
                    type: "conversation.item.create",
                    item: {
                      type: "message",
                      role: turn.role,
                      content: [
                        {
                          type: turn.role === "user" ? "input_text" : "text",
                          text: turn.content.slice(0, 1200),
                        },
                      ],
                    },
                  })
                );
              }

              dc.send(
                JSON.stringify({
                  type: "response.create",
                  response: {
                    instructions: buildVoiceResumeInstructions(resumeCp),
                  },
                })
              );
              screenBlankCheckpointRef.current = null;
              saveScreenBlankCheckpoint(null);
              setResumeBanner("Welcome back — picking up right where we left off.");
              window.setTimeout(() => setResumeBanner(null), 5000);
            } else {
              dc.send(
                JSON.stringify({
                  type: "response.create",
                  response: {
                    instructions:
                      "Deliver a warm, concise single-sentence greeting introducing yourself as RouteLLM AI Copilot and asking how you can help with RouteLLM today.",
                  },
                })
              );
            }

            greetingSafetyTimerRef.current = setTimeout(() => {
              ungateGreetingMic();
            }, 5500);
          }
        };

        dc.onmessage = (event) => {
          if (voiceSessionSeqRef.current !== seq) return;
          try {
            const msg = JSON.parse(event.data as string) as {
              type?: string;
              item_id?: string;
              transcript?: string;
              delta?: string;
              call_id?: string;
              name?: string;
              arguments?: string;
            };

            if (msg.type === "output_audio_buffer.started" || msg.type === "response.audio.delta") {
              setVoiceStatus("speaking");
            } else if (
              (msg.type === "response.output_audio_transcript.delta" ||
                msg.type === "response.audio_transcript.delta") &&
              typeof msg.delta === "string"
            ) {
              inProgressAssistantTranscriptRef.current += msg.delta;
              setVoiceStatus("speaking");
            } else if (
              msg.type === "output_audio_buffer.stopped" ||
              msg.type === "response.done"
            ) {
              ungateGreetingMic();
              setVoiceStatus("listening");
            } else if (msg.type === "input_audio_buffer.speech_started") {
              inProgressAssistantTranscriptRef.current = "";
              setVoiceStatus("listening");
            } else if (msg.type === "conversation.item.input_audio_transcription.completed") {
              const userTranscript = (msg.transcript || "").trim();
              if (userTranscript) {
                // If user has an image staged while talking, bridge it through Vision immediately!
                if (attachedImageRef.current) {
                  const stagedImg = attachedImageRef.current;
                  setAttachedImage(null);
                  attachedImageRef.current = null;
                  void sendChatMessage(userTranscript, {
                    imageOverride: stagedImg,
                    bridgeToActiveVoice: true,
                    source: "vision",
                  });
                } else {
                  setMessages((prev) => [
                    ...prev,
                    {
                      id: nextId("vusr"),
                      role: "user",
                      content: userTranscript,
                      source: "voice",
                    },
                  ]);
                }
              }
            } else if (
              msg.type === "response.output_audio_transcript.done" ||
              msg.type === "response.audio_transcript.done"
            ) {
              const itemId = msg.item_id || "";
              const transcript = (msg.transcript || "").trim();
              inProgressAssistantTranscriptRef.current = "";
              if (transcript && (!itemId || !seenVoiceItemIdsRef.current.has(itemId))) {
                if (itemId) seenVoiceItemIdsRef.current.add(itemId);
                setMessages((prev) => [
                  ...prev,
                  {
                    id: nextId("vasst"),
                    role: "assistant",
                    content: transcript,
                    source: "voice",
                  },
                ]);
              }
            } else if (
              msg.type === "response.function_call_arguments.done" &&
              msg.call_id &&
              msg.name
            ) {
              void handleRealtimeFunctionCall(msg.call_id, msg.name, msg.arguments || "{}");
            }
          } catch {
            // ignore malformed frames
          }
        };

        dc.onclose = () => {
          if (voiceSessionSeqRef.current === seq) {
            if (!userEndedVoiceRef.current && !screenBlankCheckpointRef.current) {
              const cp = buildCurrentCheckpoint("voice");
              screenBlankCheckpointRef.current = cp;
              saveScreenBlankCheckpoint(cp);
            }
            stopLiveVoice({ intentional: false });
          }
        };

        // 4. SDP Offer/Answer exchange directly with OpenAI Realtime WebRTC endpoint
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);

        const sdpRes = await fetch(sessJson.webrtcUrl, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${sessJson.clientSecret}`,
            "Content-Type": "application/sdp",
          },
          body: offer.sdp,
        });

        if (!sdpRes.ok) {
          const sdpErr = await sdpRes.text();
          throw new Error(
            `Realtime WebRTC handshake failed (${sdpRes.status}): ${sdpErr.slice(0, 180)}`
          );
        }
        if (voiceSessionSeqRef.current !== seq) return;

        const answerSdp = await sdpRes.text();
        await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
      } catch (err) {
        stopLiveVoice({ intentional: false });
        if (resumeCp) {
          // Mobile browsers may require a fresh tap after screen wake to re-open mic/audio
          setPendingManualResume(resumeCp);
          setResumeBanner(
            "Screen woke up — tap Resume to pick up your voice conversation right where we left off."
          );
          setVoiceStatus("idle");
        } else {
          setVoiceStatus("error");
          setErrorBanner(
            err instanceof Error ? err.message : "Could not connect to Live Voice."
          );
        }
      } finally {
        voiceStartingRef.current = false;
      }
    },
    [
      acquireWakeLock,
      buildCopilotAuthHeaders,
      buildCurrentCheckpoint,
      handleRealtimeFunctionCall,
      pathname,
      sendChatMessage,
      stopLiveVoice,
      ungateGreetingMic,
    ]
  );

  const toggleVoiceMute = useCallback(() => {
    ungateGreetingMic();
    const nextMuted = !voiceMutedRef.current;
    voiceMutedRef.current = nextMuted;
    setVoiceMuted(nextMuted);
    const stream = localStreamRef.current;
    if (stream) {
      for (const track of stream.getAudioTracks()) {
        track.enabled = !nextMuted;
      }
    }
  }, [ungateGreetingMic]);

  const interruptVoiceAi = useCallback(() => {
    ungateGreetingMic();
    const dc = dataChannelRef.current;
    if (dc && dc.readyState === "open") {
      dc.send(JSON.stringify({ type: "response.cancel" }));
      dc.send(JSON.stringify({ type: "output_audio_buffer.clear" }));
      setVoiceStatus("listening");
    }
  }, [ungateGreetingMic]);

  // Resume interrupted Live Voice or TTS seamlessly when screen wakes up
  const resumeFromCheckpoint = useCallback(
    async (cp: ScreenBlankCheckpoint, fromUserGesture = false) => {
      if (resumeInFlightRef.current) return;
      resumeInFlightRef.current = true;
      try {
        if (cp.mode === "tts") {
          const audioEl = ttsAudioRef.current;
          if (audioEl && !audioEl.ended && audioEl.readyState >= 2) {
            try {
              await audioEl.play();
              screenBlankCheckpointRef.current = null;
              saveScreenBlankCheckpoint(null);
              setPendingManualResume(null);
              setResumeBanner("Resumed audio right where we left off.");
              window.setTimeout(() => setResumeBanner(null), 4000);
              void acquireWakeLock();
              return;
            } catch {
              // Browser requires a tap gesture after wake
              if (!fromUserGesture) {
                setPendingManualResume(cp);
                setResumeBanner("Screen woke up — tap Resume to continue speaking where we left off.");
                return;
              }
            }
          }
          if (cp.ttsText && cp.ttsMessageId) {
            const remaining = computeRemainingSpokenText(
              cp.ttsText,
              cp.ttsCurrentTimeSec ?? 0,
              cp.ttsDurationSec ?? 0
            );
            if (remaining) {
              setPendingManualResume(null);
              screenBlankCheckpointRef.current = null;
              saveScreenBlankCheckpoint(null);
              setResumeBanner("Picking up right where we left off...");
              window.setTimeout(() => setResumeBanner(null), 4000);
              await speakText(cp.ttsMessageId, remaining, { forceStart: true });
              return;
            }
          }
          saveScreenBlankCheckpoint(null);
          return;
        }

        // Mode === "voice"
        const dc = dataChannelRef.current;
        const pc = pcRef.current;
        const channelHealthy =
          dc &&
          dc.readyState === "open" &&
          pc &&
          pc.connectionState !== "failed" &&
          pc.connectionState !== "closed";

        if (channelHealthy) {
          // WebRTC connection survived screen sleep! Restore AudioContext & remote playback first
          if (audioCtxRef.current && audioCtxRef.current.state === "suspended") {
            await audioCtxRef.current.resume().catch(() => undefined);
          }
          if (remoteAudioRef.current) {
            await remoteAudioRef.current.play().catch(() => undefined);
          }
          void acquireWakeLock();

          if (cp.wasSpeaking) {
            // Seamlessly finish interrupted utterance without repeating initial greeting
            dc.send(JSON.stringify({ type: "response.cancel" }));
            dc.send(JSON.stringify({ type: "output_audio_buffer.clear" }));
            dc.send(
              JSON.stringify({
                type: "response.create",
                response: {
                  instructions: buildVoiceResumeInstructions(cp),
                },
              })
            );
            setResumeBanner("Welcome back — picking up right where we left off.");
          } else {
            setResumeBanner("Live Voice re-activated.");
          }
          screenBlankCheckpointRef.current = null;
          saveScreenBlankCheckpoint(null);
          setPendingManualResume(null);
          window.setTimeout(() => setResumeBanner(null), 4500);
          return;
        }

        // WebRTC dropped while screen was blank — auto-reconnect with full memory & exact continuation
        setIsOpen(true);
        setActiveTab("voice");
        await startLiveVoice({ resumeCheckpoint: cp });
      } finally {
        resumeInFlightRef.current = false;
      }
    },
    [acquireWakeLock, speakText, startLiveVoice]
  );

  // Screen Blank / Sleep / Wake lifecycle listener (visibilitychange + pagehide + pageshow + focus)
  useEffect(() => {
    if (typeof document === "undefined") return;

    const captureIfActive = () => {
      const voiceActive =
        !userEndedVoiceRef.current &&
        (voiceStatusRef.current === "connected" ||
          voiceStatusRef.current === "listening" ||
          voiceStatusRef.current === "speaking" ||
          voiceStatusRef.current === "connecting" ||
          dataChannelRef.current?.readyState === "open");

      if (voiceActive) {
        const cp = buildCurrentCheckpoint("voice");
        screenBlankCheckpointRef.current = cp;
        saveScreenBlankCheckpoint(cp);
        releaseWakeLock();
        return;
      }

      if (playingTtsIdRef.current && ttsMetaRef.current) {
        const cp = buildCurrentCheckpoint("tts");
        screenBlankCheckpointRef.current = cp;
        saveScreenBlankCheckpoint(cp);
        releaseWakeLock();
      }
    };

    const handleWake = () => {
      if (document.visibilityState !== "visible") return;
      const cp = screenBlankCheckpointRef.current ?? loadScreenBlankCheckpoint();
      if (!cp) {
        // Re-acquire wake lock if Live Voice or TTS is still actively running
        if (
          voiceStatusRef.current === "connected" ||
          voiceStatusRef.current === "listening" ||
          voiceStatusRef.current === "speaking" ||
          Boolean(playingTtsIdRef.current)
        ) {
          void acquireWakeLock();
          if (audioCtxRef.current?.state === "suspended") {
            void audioCtxRef.current.resume().catch(() => undefined);
          }
          if (remoteAudioRef.current?.paused && remoteAudioRef.current.srcObject) {
            void remoteAudioRef.current.play().catch(() => undefined);
          }
        }
        return;
      }
      // Small grace delay lets OS restore network & audio hardware after screen unlock
      window.setTimeout(() => {
        if (document.visibilityState === "visible") {
          void resumeFromCheckpoint(cp, false);
        }
      }, 350);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        captureIfActive();
      } else if (document.visibilityState === "visible") {
        handleWake();
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", captureIfActive);
    window.addEventListener("pageshow", handleWake);
    window.addEventListener("focus", handleWake);

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", captureIfActive);
      window.removeEventListener("pageshow", handleWake);
      window.removeEventListener("focus", handleWake);
    };
  }, [acquireWakeLock, buildCurrentCheckpoint, releaseWakeLock, resumeFromCheckpoint]);

  // Client mount + restore persisted conversation history & interrupted screen-blank checkpoint
  useEffect(() => {
    setMounted(true);
    try {
      const savedTurns = loadCopilotHistory();
      if (savedTurns.length > 0) {
        setMessages([INITIAL_WELCOME_MESSAGE, ...savedTurns]);
      }

      const savedCp = loadScreenBlankCheckpoint();
      if (savedCp) {
        setIsOpen(true);
        if (savedCp.mode === "voice") {
          setActiveTab("voice");
          setVoice(savedCp.voice || "marin");
          setVoiceProfile(savedCp.voiceProfile || "realtime_voice_primary");
        }
        setPendingManualResume(savedCp);
        setResumeBanner(
          "Your previous Copilot conversation was paused when the screen went blank. Tap Resume to pick up right where we left off."
        );
      }

      const params = new URLSearchParams(window.location.search);
      const q = params.get("copilot");
      if (q === "open") {
        setIsOpen(true);
        setActiveTab("chat");
      } else if (q === "voice") {
        setIsOpen(true);
        setActiveTab("voice");
      }
    } catch {
      // ignore
    }
  }, []);

  // Image file selection + Clipboard paste + Live Voice Vision Bridge
  const handleImageFile = useCallback(
    async (file: File) => {
      setErrorBanner(null);
      try {
        const compressed = await compressImageToDataUri(file);
        // Live Voice <-> Vision Bridge: auto-analyze & speak aloud immediately when Live Voice is open!
        if (dataChannelRef.current?.readyState === "open") {
          void sendChatMessage(
            "Analyze this uploaded screenshot/diagram carefully for RouteLLM and summarize any visible UI state, configuration, or errors.",
            {
              imageOverride: compressed,
              bridgeToActiveVoice: true,
              source: "vision",
            }
          );
        } else {
          setAttachedImage(compressed);
          attachedImageRef.current = compressed;
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : "Image upload failed.");
      }
    },
    [sendChatMessage]
  );

  const handlePaste = useCallback(
    (e: React.ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith("image/")) {
          const file = items[i].getAsFile();
          if (file) {
            e.preventDefault();
            void handleImageFile(file);
            return;
          }
        }
      }
    },
    [handleImageFile]
  );

  // Push-to-Talk Dictation (MediaRecorder -> POST /api/copilot/transcribe) preserving attachedImage
  const toggleDictation = useCallback(async () => {
    if (recordingDictation) {
      mediaRecorderRef.current?.stop();
      setRecordingDictation(false);
      return;
    }

    setErrorBanner(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : MediaRecorder.isTypeSupported("audio/mp4")
        ? "audio/mp4"
        : "";
      const mr = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      recordedChunksRef.current = [];
      mediaRecorderRef.current = mr;

      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
      };

      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recordedChunksRef.current, {
          type: mr.mimeType || "audio/webm",
        });
        if (blob.size < 400) return;

        setTranscribing(true);
        try {
          const dataUri = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(String(reader.result || ""));
            reader.onerror = () => reject(new Error("Could not read recorded audio."));
            reader.readAsDataURL(blob);
          });

          const sttHeaders: Record<string, string> = { "Content-Type": "application/json" };
          if (activeTenantIdRef.current) {
            sttHeaders["X-Tenant-Id"] = activeTenantIdRef.current;
          }
          const res = await fetch("/api/copilot/transcribe", {
            method: "POST",
            headers: sttHeaders,
            body: JSON.stringify({ audioDataUri: dataUri }),
          });
          const data = (await res.json()) as { text?: string; error?: string };
          if (!res.ok) throw new Error(data.error || "Transcription failed.");
          if (data.text) {
            setInputText((prev) => (prev ? `${prev} ${data.text}` : data.text || ""));
          }
        } catch (err) {
          setErrorBanner(err instanceof Error ? err.message : "Dictation failed.");
        } finally {
          setTranscribing(false);
        }
      };

      mr.start();
      setRecordingDictation(true);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Microphone permission denied for dictation."
      );
    }
  }, [recordingDictation]);

  // Share Copilot link (?copilot=open or ?copilot=voice)
  const handleShare = useCallback(async () => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.searchParams.set("copilot", activeTab === "voice" ? "voice" : "open");
    const shareUrl = url.toString();

    if (navigator.share) {
      try {
        await navigator.share({
          title: "RouteLLM AI Copilot",
          text: "Talk or chat with RouteLLM AI Copilot (Voice · Vision · Multi-Agent RAG).",
          url: shareUrl,
        });
        return;
      } catch {
        // user cancelled or unsupported — fall back to clipboard
      }
    }
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(shareUrl);
      setSharedFeedback(true);
      setTimeout(() => setSharedFeedback(false), 1800);
    }
  }, [activeTab]);

  // Hide sitewide floating widget when viewing embedded /copilot page
  if (!embedded && pathname === "/copilot") {
    return null;
  }

  // Deterministic SSR safety for floating widget
  if (!embedded && !mounted) {
    return null;
  }

  const closeMobileDrawerOnNav = () => {
    if (!embedded) setIsOpen(false);
  };

  // Floating bottom-right dual pills when closed
  if (!embedded && !isOpen) {
    return (
      <div className="fixed bottom-4 right-4 sm:bottom-6 sm:right-6 z-40 flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setIsOpen(true);
            setActiveTab("voice");
            void startLiveVoice();
          }}
          className="px-3.5 py-2.5 rounded-full bg-gradient-to-r from-indigo-600 via-blue-600 to-cyan-500 hover:brightness-110 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xl shadow-indigo-600/30 transition"
          aria-label="Start Live Voice with RouteLLM AI Copilot"
        >
          <Mic className="w-3.5 h-3.5" />
          <span>Talk</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setIsOpen(true);
            setActiveTab("chat");
          }}
          className="px-4 py-2.5 rounded-full future-glass hover:border-indigo-400/60 dark:hover:border-cyan-400/50 text-slate-900 dark:text-white inline-flex items-center gap-2 shadow-xl transition"
          aria-label="Open RouteLLM AI Copilot"
        >
          <RouteLLMMark className="w-5 h-5 shrink-0" />
          <div className="text-left leading-tight">
            <p className="text-xs font-semibold">AI Copilot</p>
            <p className="text-[9.5px] font-mono text-slate-500 dark:text-slate-400">
              Voice · Vision · Agents
            </p>
          </div>
        </button>
      </div>
    );
  }

  const containerClass = embedded
    ? "w-full max-w-5xl mx-auto h-[calc(100vh-5.5rem)] flex flex-col future-glass rounded-3xl overflow-hidden shadow-2xl"
    : "fixed inset-0 sm:inset-auto sm:bottom-5 sm:right-5 z-50 w-full sm:w-[440px] md:w-[480px] h-full sm:h-[min(82vh,720px)] flex flex-col future-glass sm:rounded-3xl overflow-hidden shadow-2xl";

  const orbScale = 1 + voiceLevel * 0.28;

  return (
    <div className={containerClass} onPaste={handlePaste}>
      {/* Hidden Remote WebRTC Audio Element */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-200/80 dark:border-white/[0.08] bg-white/85 dark:bg-[#050814]/85 backdrop-blur-xl flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          {embedded ? (
            <RouteLLMLogo size="sm" subtitle="Multimodal AI Copilot" />
          ) : (
            <>
              <RouteLLMMark className="w-7 h-7 shrink-0" />
              <div className="min-w-0">
                <p className="font-display text-sm font-bold text-slate-950 dark:text-white truncate">
                  RouteLLM AI Copilot
                </p>
                <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate flex items-center gap-1.5">
                  {activeTenantId ? (
                    <>
                      <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                        Live: {activeMembership?.tenantName || "Workspace"}
                      </span>
                      <span>· Voice · Vision</span>
                    </>
                  ) : (
                    "Firestore Vector · WebRTC Voice · Vision"
                  )}
                </p>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleShare()}
            title="Share Copilot link"
            className="p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.07] transition"
          >
            {sharedFeedback ? (
              <Check className="w-4 h-4 text-emerald-500" />
            ) : (
              <Share2 className="w-4 h-4" />
            )}
          </button>

          {!embedded && (
            <Link
              href="/copilot"
              onClick={closeMobileDrawerOnNav}
              title="Open full-screen Copilot"
              className="p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.07] transition"
            >
              <Maximize2 className="w-4 h-4" />
            </Link>
          )}

          {!embedded && (
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              title="Minimize Copilot"
              className="p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.07] transition"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Mode Switcher Bar (Chat & Vision | Live Voice) + Auto-Speak */}
      <div className="px-4 py-2 border-b border-slate-200/70 dark:border-white/[0.06] bg-slate-50/70 dark:bg-white/[0.02] flex items-center justify-between gap-2 shrink-0">
        <div className="inline-flex p-0.5 rounded-xl bg-slate-200/70 dark:bg-white/[0.06]">
          <button
            type="button"
            onClick={() => setActiveTab("chat")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition ${
              activeTab === "chat"
                ? "bg-white dark:bg-[#0B1120] text-indigo-700 dark:text-cyan-300 shadow-sm"
                : "text-slate-600 dark:text-slate-400"
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            Chat &amp; Vision
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("voice")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition ${
              activeTab === "voice"
                ? "bg-white dark:bg-[#0B1120] text-indigo-700 dark:text-cyan-300 shadow-sm"
                : "text-slate-600 dark:text-slate-400"
            }`}
          >
            <Mic className="w-3.5 h-3.5" />
            Live Voice
            {voiceStatus === "connected" ||
            voiceStatus === "listening" ||
            voiceStatus === "speaking" ? (
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            ) : null}
          </button>
        </div>

        <button
          type="button"
          onClick={() => setAutoSpeak((v) => !v)}
          title="Auto-speak chat replies aloud"
          className={`px-2.5 py-1 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 border transition ${
            autoSpeak
              ? "bg-indigo-50 dark:bg-cyan-500/15 border-indigo-300 dark:border-cyan-400/40 text-indigo-700 dark:text-cyan-300"
              : "bg-white dark:bg-white/[0.03] border-slate-200 dark:border-white/[0.08] text-slate-500 dark:text-slate-400"
          }`}
        >
          {autoSpeak ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
          <span>Auto-Speak</span>
        </button>
      </div>

      {resumeBanner && (
        <div className="mx-4 mt-3 p-3 rounded-xl bg-blue-50 dark:bg-cyan-500/10 border border-blue-200 dark:border-cyan-400/35 text-blue-900 dark:text-cyan-200 text-xs flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <RefreshCw className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-400 shrink-0" />
            <span>{resumeBanner}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {pendingManualResume && (
              <button
                type="button"
                onClick={() => void resumeFromCheckpoint(pendingManualResume, true)}
                className="keep-white px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1"
              >
                <Play className="w-3 h-3" />
                Resume
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setResumeBanner(null);
                setPendingManualResume(null);
                screenBlankCheckpointRef.current = null;
                saveScreenBlankCheckpoint(null);
              }}
              className="p-0.5 text-slate-500 hover:text-slate-900 dark:hover:text-white"
              aria-label="Dismiss resume notice"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {errorBanner && (
        <div className="mx-4 mt-3 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex items-center justify-between gap-2 shrink-0">
          <span>{errorBanner}</span>
          <button type="button" onClick={() => setErrorBanner(null)} className="p-0.5">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* LIVE VOICE PANEL */}
      {activeTab === "voice" ? (
        <div className="flex-1 overflow-y-auto p-5 flex flex-col items-center justify-between gap-5">
          {/* Voice & Profile Selectors (text-base sm:text-sm prevents iOS zoom) */}
          <div className="w-full grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[10px] font-mono uppercase tracking-wider text-slate-500 mb-1">
                Voice
              </label>
              <select
                value={voice}
                disabled={voiceStatus !== "idle" && voiceStatus !== "error"}
                onChange={(e) => setVoice(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#070B14] border border-slate-200 dark:border-white/10 text-base sm:text-sm text-slate-900 dark:text-white"
              >
                {VOICES.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase tracking-wider text-slate-500 mb-1">
                Voice Model
              </label>
              <select
                value={voiceProfile}
                disabled={voiceStatus !== "idle" && voiceStatus !== "error"}
                onChange={(e) => setVoiceProfile(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#070B14] border border-slate-200 dark:border-white/10 text-base sm:text-sm text-slate-900 dark:text-white"
              >
                {VOICE_PROFILES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Interactive Reactive Voice Orb */}
          <div className="flex flex-col items-center gap-4 my-auto py-4">
            <button
              type="button"
              onClick={() => {
                if (voiceStatus === "idle" || voiceStatus === "error") {
                  void startLiveVoice();
                } else {
                  interruptVoiceAi();
                }
              }}
              style={{ transform: `scale(${orbScale.toFixed(3)})` }}
              className={`relative w-32 h-32 rounded-full flex items-center justify-center transition-transform duration-100 shadow-2xl ${
                voiceStatus === "speaking"
                  ? "bg-gradient-to-br from-cyan-400 via-blue-600 to-violet-600 shadow-cyan-500/40"
                  : voiceStatus === "listening" || voiceStatus === "connected"
                  ? "bg-gradient-to-br from-indigo-600 via-blue-600 to-cyan-500 shadow-indigo-500/35"
                  : voiceStatus === "connecting"
                  ? "bg-gradient-to-br from-slate-500 to-indigo-500 animate-pulse"
                  : "bg-gradient-to-br from-indigo-600 to-cyan-500 hover:brightness-110"
              }`}
              aria-label="Live Voice Orb"
            >
              <span className="absolute inset-2 rounded-full bg-white/15 backdrop-blur-sm border border-white/30" />
              {voiceStatus === "connecting" ? (
                <Loader2 className="relative w-10 h-10 text-white animate-spin" />
              ) : (
                <Mic className="relative w-10 h-10 text-white" />
              )}
            </button>

            <div className="text-center space-y-1">
              <p className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                {voiceStatus === "idle"
                  ? "Tap the orb to start Live Voice"
                  : voiceStatus === "connecting"
                  ? "Establishing WebRTC speech-to-speech..."
                  : voiceStatus === "speaking"
                  ? "RouteLLM Copilot is speaking..."
                  : voiceStatus === "listening" || voiceStatus === "connected"
                  ? "Listening — speak naturally or upload a screenshot"
                  : "Voice connection error — tap to retry"}
              </p>
              {activeVoiceTool && (
                <p className="text-[11px] font-mono text-indigo-600 dark:text-cyan-300">
                  Running server tool: {activeVoiceTool}...
                </p>
              )}
              <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xs">
                Full-duplex WebRTC with Firestore Vector RAG, live web search, and instant Vision
                bridge if you attach a screenshot.
              </p>
            </div>
          </div>

          {/* Voice Action Controls + Live Voice Screenshot Upload */}
          <div className="w-full flex flex-wrap items-center justify-center gap-2">
            {voiceStatus === "idle" || voiceStatus === "error" ? (
              <button
                type="button"
                onClick={() => void startLiveVoice()}
                className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-cyan-500 hover:brightness-110 text-white text-xs font-semibold inline-flex items-center gap-2 shadow-lg"
              >
                <Mic className="w-4 h-4" />
                Connect Live Voice
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={toggleVoiceMute}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border ${
                    voiceMuted
                      ? "bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-400/40 text-amber-800 dark:text-amber-200"
                      : "bg-white dark:bg-white/[0.05] border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-200"
                  }`}
                >
                  {voiceMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                  {voiceMuted ? "Unmute" : "Mute"}
                </button>

                <button
                  type="button"
                  onClick={interruptVoiceAi}
                  className="px-3.5 py-2 rounded-xl bg-white dark:bg-white/[0.05] border border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Square className="w-3.5 h-3.5" />
                  Interrupt
                </button>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3.5 py-2 rounded-xl bg-indigo-50 dark:bg-cyan-500/15 border border-indigo-200 dark:border-cyan-400/30 text-indigo-700 dark:text-cyan-300 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  Show Screen
                </button>

                <button
                  type="button"
                  onClick={() => stopLiveVoice({ intentional: true })}
                  className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <PhoneOff className="w-3.5 h-3.5" />
                  End
                </button>
              </>
            )}
          </div>
        </div>
      ) : (
        /* CHAT & VISION TRANSCRIPT */
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {messages.length <= 1 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={streaming}
                  onClick={() => void sendChatMessage(q)}
                  className="text-left p-2.5 rounded-xl bg-white/90 dark:bg-white/[0.04] hover:border-indigo-400 dark:hover:border-cyan-400/40 border border-slate-200/90 dark:border-white/[0.08] text-[11.5px] text-slate-700 dark:text-slate-300 transition"
                >
                  {q}
                </button>
              ))}
            </div>
          )}

          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}
            >
              <div
                className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 ${
                  m.role === "user"
                    ? "bg-gradient-to-br from-indigo-600 to-blue-600 text-white shadow-md"
                    : "bg-white dark:bg-[#0B1120]/90 border border-slate-200/90 dark:border-white/[0.08] shadow-sm"
                }`}
              >
                {m.imagePreview && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={m.imagePreview}
                    alt="Uploaded screenshot"
                    className="max-h-48 rounded-xl mb-2 border border-white/20 object-contain"
                  />
                )}

                {m.role === "user" ? (
                  <p className="text-[13px] leading-relaxed whitespace-pre-wrap">{m.content}</p>
                ) : (
                  <>
                    {/* Specialist Agent Attribution Badges */}
                    {m.agents && m.agents.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1 mb-2">
                        {m.agents.map((ag) => (
                          <span
                            key={ag.id}
                            className="px-2 py-0.5 rounded-full text-[9.5px] font-mono font-medium bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-400/25"
                          >
                            {ag.shortLabel}
                          </span>
                        ))}
                        {m.usedLiveTelemetry && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-mono font-semibold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-300/80 dark:border-emerald-400/35">
                            <Activity className="w-2.5 h-2.5" />
                            Live Workspace
                          </span>
                        )}
                        {m.usedFirestoreVector && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-mono bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-400/25">
                            <Database className="w-2.5 h-2.5" />
                            Firestore Vector
                          </span>
                        )}
                        {m.usedWebSearch && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-mono bg-cyan-50 dark:bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-200/80 dark:border-cyan-400/25">
                            <Globe className="w-2.5 h-2.5" />
                            Live Web
                          </span>
                        )}
                      </div>
                    )}

                    {m.content ? (
                      <CopilotMarkdown
                        content={m.content}
                        onNavigateInternal={closeMobileDrawerOnNav}
                      />
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Thinking...
                      </span>
                    )}

                    {/* Grounded Source Citations */}
                    {m.sources && m.sources.length > 0 && (
                      <div className="mt-2.5 pt-2 border-t border-slate-200/70 dark:border-white/[0.07] flex flex-wrap gap-1.5">
                        {m.sources.slice(0, 4).map((src) => (
                          <a
                            key={src.id}
                            href={src.url}
                            target={src.sourceType === "live_web" ? "_blank" : undefined}
                            rel={src.sourceType === "live_web" ? "noopener noreferrer" : undefined}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-white/[0.05] hover:bg-indigo-50 dark:hover:bg-cyan-500/15 text-[10px] font-mono text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-white/[0.08] max-w-[200px] truncate"
                            title={src.title}
                          >
                            <span className="truncate">{src.title}</span>
                            {src.sourceType === "live_web" && (
                              <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                            )}
                          </a>
                        ))}
                      </div>
                    )}

                    {/* Copy & On-Demand Listen Controls */}
                    {m.content && (
                      <div className="mt-2 flex items-center gap-2 text-[10.5px] text-slate-500 dark:text-slate-400">
                        <button
                          type="button"
                          onClick={() => {
                            if (navigator.clipboard) {
                              void navigator.clipboard.writeText(m.content);
                              setCopiedId(m.id);
                              setTimeout(() => setCopiedId(null), 1600);
                            }
                          }}
                          className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white transition"
                        >
                          {copiedId === m.id ? (
                            <Check className="w-3 h-3 text-emerald-500" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          {copiedId === m.id ? "Copied" : "Copy"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void speakText(m.id, m.content)}
                          className="inline-flex items-center gap-1 hover:text-indigo-600 dark:hover:text-cyan-300 transition"
                        >
                          <Volume2 className="w-3 h-3" />
                          {playingTtsId === m.id ? "Stop" : "Listen"}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          ))}

          {statusLine && (
            <div className="flex items-center gap-2 text-[11px] font-mono text-indigo-600 dark:text-cyan-300 px-1">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>{statusLine}</span>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>
      )}

      {/* Hidden Shared Image Picker (supports iPhone/Android gallery + screenshots) */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImageFile(f);
          e.target.value = "";
        }}
      />

      {/* Image Attachment Preview Bar with 1-Tap Analyze Now */}
      {attachedImage && activeTab === "chat" && (
        <div className="mx-3 mb-2 p-2 rounded-2xl bg-indigo-50/80 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-400/30 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={attachedImage.dataUri}
              alt="Staged upload"
              className="w-10 h-10 rounded-lg object-cover border border-indigo-200 dark:border-white/15 shrink-0"
            />
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-slate-900 dark:text-white truncate">
                {attachedImage.fileName}
              </p>
              <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                {attachedImage.sizeKb} KB · High-Detail Vision
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={streaming}
              onClick={() =>
                void sendChatMessage(
                  inputText.trim() || "Analyze this screenshot/diagram for RouteLLM."
                )
              }
              className="px-2.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold"
            >
              Analyze Now
            </button>
            <button
              type="button"
              onClick={() => {
                setAttachedImage(null);
                attachedImageRef.current = null;
              }}
              className="p-1 text-slate-500 hover:text-rose-500"
              aria-label="Remove image"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Composer Footer (Chat Mode) */}
      {activeTab === "chat" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendChatMessage(inputText);
          }}
          className="p-3 border-t border-slate-200/80 dark:border-white/[0.08] bg-white/90 dark:bg-[#050814]/90 shrink-0"
        >
          <div className="flex items-end gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Upload screenshot or diagram (or paste image)"
              className="p-2.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] text-slate-600 dark:text-slate-300 shrink-0 transition"
            >
              <ImagePlus className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => void toggleDictation()}
              disabled={transcribing}
              title={recordingDictation ? "Stop dictation" : "Push-to-talk voice dictation"}
              className={`p-2.5 rounded-xl shrink-0 transition ${
                recordingDictation
                  ? "bg-rose-600 text-white animate-pulse"
                  : "bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] text-slate-600 dark:text-slate-300"
              }`}
            >
              {transcribing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : recordingDictation ? (
                <Square className="w-4 h-4" />
              ) : (
                <Mic className="w-4 h-4" />
              )}
            </button>

            <textarea
              rows={1}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  if (!streaming) void sendChatMessage(inputText);
                }
              }}
              placeholder="Ask anything about RouteLLM or paste a screenshot..."
              className="flex-1 resize-none px-3.5 py-2.5 rounded-xl bg-slate-100/80 dark:bg-white/[0.05] border border-slate-200 dark:border-white/10 text-base sm:text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-indigo-500 dark:focus:border-cyan-400 max-h-28"
            />

            <button
              type="submit"
              disabled={streaming || (!inputText.trim() && !attachedImage)}
              className="p-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-cyan-500 hover:brightness-110 text-white disabled:opacity-45 shrink-0 shadow-sm transition"
              aria-label="Send message"
            >
              {streaming ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

