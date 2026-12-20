// Only carry the known profile → members path. Never accept arbitrary return URLs.
export function pageOrigin(params: Pick<URLSearchParams, "getAll">) {
  const sources = params.getAll("from");
  const source = sources.length === 1 ? sources[0] : null;
  if (source === "me") return { source, href: "/me", label: "settingsBackToMe" } as const;
  if (source === "members") {
    const parents = params.getAll("membersFrom");
    const fromMe = parents.length === 1 && parents[0] === "me";
    return { source, fromMe, href: fromMe ? "/members?from=me" : "/members", label: "membersBack" } as const;
  }
  return { source: null, href: "/chat", label: "commonBackToChat" } as const;
}
