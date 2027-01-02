type Params = Pick<URLSearchParams, "getAll">;

const parents = {
  album: { href: "/album", label: "albumBack" },
  schedule: { href: "/schedule", label: "scheduleBackToCalendar" },
  notes: { href: "/notes", label: "notesBack" },
  me: { href: "/me", label: "settingsBackToMe" },
} as const;
export type MemberSource = keyof typeof parents;

// Only one known tab can be a return destination. Never forward an arbitrary URL.
function memberSource(values: string[]): MemberSource | null {
  const [name] = values;
  if (values.length !== 1) return null;
  return name === "me" || name === "album" || name === "schedule" || name === "notes" ? name : null;
}

export function membersHref(source?: MemberSource | null) {
  return source ? `/members?from=${source}` as const : "/members";
}

export function membersOrigin(params: Params) {
  const source = memberSource(params.getAll("from"));
  const back = source ? parents[source] : { href: "/chat", label: "commonBackToChat" } as const;
  return { ...back, childOrigin: source ? "from=members&membersFrom=" + source : "from=members" };
}

export function pageOrigin(params: Params) {
  const sources = params.getAll("from");
  const source = sources.length === 1 ? sources[0] : null;
  if (source === "me") return { source, ...parents.me } as const;
  if (source === "members") {
    const parent = memberSource(params.getAll("membersFrom"));
    return { source, parent, href: membersHref(parent), label: "membersBack" } as const;
  }
  return { source: null, href: "/chat", label: "commonBackToChat" } as const;
}
