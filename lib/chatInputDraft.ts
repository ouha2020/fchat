export type SendTextResult = boolean | void;

export type ChatTextDraft =
  | { to: "whisper"; memberId: string; text: string }
  | { to: "assistant"; text: string }
  | { to: "family"; text: string };

// Accept all UI languages irrespective of the current device language. Keep
// legacy commands, but don't take ordinary mentions of the character as commands.
const assistantPrefix = /^(?:[@＠][ \t　]*(?:小芽|ふたば|sprout(?![a-z0-9_]))|(?:[@＠][ \t　]*)?(?:家庭助理|家庭管家|小管家|おうちアシスタント|ホームアシスタント|おうち係|home[ \t　]+assistant))/iu;

export function resolveChatDraft(
  input: string, whisperTargetId: string | null, assistantSelected: boolean,
): ChatTextDraft {
  const text = input.trim();
  // An unavailable or ambiguous private target still owns the draft. The
  // caller must block submission until it can validate the same member.
  if (whisperTargetId !== null) return { to: "whisper", memberId: whisperTargetId, text };
  const prefix = assistantPrefix.exec(text);
  if (prefix) {
    return { to: "assistant", text: text.slice(prefix[0].length).replace(/^[\s,，、。:：]+/u, "") };
  }
  return { to: assistantSelected ? "assistant" : "family", text };
}

export function shouldClearTextAfterSend(result: SendTextResult): boolean {
  return result !== false;
}
