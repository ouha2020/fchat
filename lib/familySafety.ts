// Keep this version in sync with the database's accepted policy.
export const FAMILY_SAFETY_POLICY = "family-safety-v1";
export type JoinAge = "adult" | "teen";
export type AgeChoice = JoinAge | "under12" | "";

export function canJoin(age: AgeChoice): age is JoinAge {
  return age === "adult" || age === "teen";
}
