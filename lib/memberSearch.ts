export function matchesMember(name: string, query: string) {
  return name.normalize("NFKC").toLowerCase().includes(query.trim().normalize("NFKC").toLowerCase());
}
