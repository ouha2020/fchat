const PREFIX = "family-chat:dismissed-important";

function storageKey(familyId: string, memberId: string): string {
  return `${PREFIX}:${familyId}:${memberId}`;
}

export function getDismissedImportantIds(
  familyId: string,
  memberId: string,
): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(storageKey(familyId, memberId));
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter(Boolean) : []);
  } catch {
    return new Set();
  }
}

export function saveDismissedImportantIds(
  familyId: string,
  memberId: string,
  ids: Set<string>,
): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(
      storageKey(familyId, memberId),
      JSON.stringify(Array.from(ids)),
    );
    return true;
  } catch {
    return false;
  }
}

export function dismissImportantNotification(
  familyId: string,
  memberId: string,
  notificationId: string,
  currentIds: ReadonlySet<string>,
): Set<string> {
  const next = getDismissedImportantIds(familyId, memberId);
  next.add(notificationId);
  if (saveDismissedImportantIds(familyId, memberId, next)) return next;
  // Keep earlier dismissals in this chat when the device cannot store preferences.
  return new Set(currentIds).add(notificationId);
}
