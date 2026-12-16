/**
 * Copilot Session Continuity & Screen-Blank Recovery Helpers.
 * Tracks live speech/TTS interruption checkpoints across screen lock, sleep,
 * and tab backgrounding so RouteLLM Copilot seamlessly picks up right where it left off.
 */

export interface PersistedCopilotTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
  source: "chat" | "voice" | "vision";
}

export interface ScreenBlankCheckpoint {
  interruptedAt: number;
  mode: "voice" | "tts";
  wasSpeaking: boolean;
  partialAssistantSpoken: string;
  lastCompletedAssistant: string;
  lastUserPrompt: string;
  voice: string;
  voiceProfile: string;
  ttsMessageId?: string;
  ttsText?: string;
  ttsCurrentTimeSec?: number;
  ttsDurationSec?: number;
}

export const COPILOT_HISTORY_STORAGE_KEY = "routellm_copilot_history_v1";
export const COPILOT_CHECKPOINT_STORAGE_KEY = "routellm_copilot_checkpoint_v1";
export const CHECKPOINT_MAX_AGE_MS = 20 * 60 * 1000; // 20 minutes

export function isCheckpointFresh(
  cp: ScreenBlankCheckpoint | null | undefined,
  nowMs: number = Date.now()
): cp is ScreenBlankCheckpoint {
  if (!cp || typeof cp.interruptedAt !== "number") return false;
  const age = nowMs - cp.interruptedAt;
  return age >= 0 && age <= CHECKPOINT_MAX_AGE_MS;
}

/**
 * Estimates the remaining unspoken text of a TTS message based on playback ratio,
 * snapping cleanly to a sentence boundary so spoken continuation sounds natural.
 */
export function computeRemainingSpokenText(
  fullText: string,
  currentTimeSec: number,
  durationSec: number
): string {
  const cleaned = fullText.trim();
  if (!cleaned) return "";
  if (!Number.isFinite(durationSec) || durationSec <= 0 || currentTimeSec <= 1) {
    return cleaned;
  }
  const ratio = Math.min(0.95, Math.max(0, currentTimeSec / durationSec));
  if (ratio >= 0.92) return "";

  const approxCharIdx = Math.floor(cleaned.length * ratio);
  // Snap slightly backward to the start of the current sentence so we never cut mid-word
  const prefix = cleaned.slice(0, approxCharIdx);
  const lastSentenceEnd = Math.max(
    prefix.lastIndexOf(". "),
    prefix.lastIndexOf("? "),
    prefix.lastIndexOf("! "),
    prefix.lastIndexOf("\n")
  );
  const resumeStart = lastSentenceEnd >= 0 ? lastSentenceEnd + 1 : Math.max(0, approxCharIdx - 40);
  return cleaned.slice(resumeStart).trim();
}

/**
 * Builds precise continuation instructions for the OpenAI Realtime WebRTC voice model
 * after a screen blank/sleep/reconnect so it NEVER repeats its initial greeting and
 * picks up right where the conversation paused.
 */
export function buildVoiceResumeInstructions(cp: ScreenBlankCheckpoint): string {
  const partial = cp.partialAssistantSpoken.trim().slice(-420);
  const lastAssistant = cp.lastCompletedAssistant.trim().slice(-320);
  const lastUser = cp.lastUserPrompt.trim().slice(-280);

  if (cp.wasSpeaking && partial) {
    return [
      "The user's screen briefly went blank or locked while you were mid-response and has just woken back up.",
      "Do NOT repeat your welcome greeting or introduce yourself again.",
      `You were answering: "${lastUser || "the user's previous question"}".`,
      `The part you were saying right before the screen blanked was: "${partial}".`,
      "Briefly say something natural like 'Picking up right where we left off—' and seamlessly finish explaining the remaining points concisely.",
    ].join(" ");
  }

  if (cp.wasSpeaking && lastAssistant) {
    return [
      "The user's screen briefly went blank while you were speaking and is now active again.",
      "Do NOT greet again. Briefly say 'Picking up where we left off—' and finish or recap the final point from your last reply:",
      `"${lastAssistant}"`,
    ].join(" ");
  }

  return [
    "The user's screen went blank and just became active again during your live conversation.",
    "Do NOT repeat your initial welcome greeting.",
    lastUser
      ? `You were discussing "${lastUser}". Briefly say in one short sentence that you're back and ready to continue where you left off.`
      : "Briefly say in one short sentence that you're back and ready to continue right where you left off.",
  ].join(" ");
}

export function saveCopilotHistory(messages: PersistedCopilotTurn[]): void {
  if (typeof window === "undefined") return;
  try {
    const compact = messages
      .filter((m) => m.id !== "welcome-static" && m.content.trim().length > 0)
      .slice(-16)
      .map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content.slice(0, 2400),
        source: m.source,
      }));
    window.sessionStorage.setItem(COPILOT_HISTORY_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    // ignore quota / private-mode storage errors
  }
}

export function loadCopilotHistory(): PersistedCopilotTurn[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.sessionStorage.getItem(COPILOT_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (m): m is PersistedCopilotTurn =>
          Boolean(m) &&
          typeof m === "object" &&
          ((m as PersistedCopilotTurn).role === "user" ||
            (m as PersistedCopilotTurn).role === "assistant") &&
          typeof (m as PersistedCopilotTurn).content === "string"
      )
      .slice(-16);
  } catch {
    return [];
  }
}

export function saveScreenBlankCheckpoint(cp: ScreenBlankCheckpoint | null): void {
  if (typeof window === "undefined") return;
  try {
    if (!cp) {
      window.sessionStorage.removeItem(COPILOT_CHECKPOINT_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(COPILOT_CHECKPOINT_STORAGE_KEY, JSON.stringify(cp));
    }
  } catch {
    // ignore storage errors
  }
}

export function loadScreenBlankCheckpoint(
  nowMs: number = Date.now()
): ScreenBlankCheckpoint | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(COPILOT_CHECKPOINT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ScreenBlankCheckpoint;
    if (!isCheckpointFresh(parsed, nowMs)) {
      window.sessionStorage.removeItem(COPILOT_CHECKPOINT_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

