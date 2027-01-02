import type { LocalSession } from "./authLocal";

function scheduleAttentionStorageKey(session: Pick<LocalSession, "family_id" | "member_id">): string {
  return `family-chat:schedule-attention:${session.family_id}:${session.member_id}`;
}

export function readScheduleAttentionDot(session: Pick<LocalSession, "family_id" | "member_id">): boolean {
  try {
    return window.localStorage.getItem(scheduleAttentionStorageKey(session)) === "1";
  } catch {
    return false;
  }
}

export function writeScheduleAttentionDot(
  session: Pick<LocalSession, "family_id" | "member_id">,
  active: boolean,
) {
  try {
    const key = scheduleAttentionStorageKey(session);
    if (active) {
      window.localStorage.setItem(key, "1");
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Local attention state is only a visual hint.
  }
}
