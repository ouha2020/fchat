export const ROLE_OPTIONS = ["father", "mother", "child"] as const;
export type FamilyRole = typeof ROLE_OPTIONS[number];
