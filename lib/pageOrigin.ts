// Never navigate to an arbitrary return URL supplied by a link.
export function pageOrigin(sources: string[]) {
  const source = sources.length === 1 ? sources[0] : null;
  if (source === "me") return { source, href: "/me", label: "settingsBackToMe" } as const;
  if (source === "members") return { source, href: "/members", label: "membersBack" } as const;
  return { source: null, href: "/chat", label: "commonBackToChat" } as const;
}
