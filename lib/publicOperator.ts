import { z } from "zod";

// Server only. These fields are deliberately public. Never derive them from
// account email, registration invitations, sending credentials or VAPID.
export function getPublicOperator() {
  const email = process.env.PUBLIC_SUPPORT_EMAIL?.trim() ?? "";
  return {
    name: process.env.PUBLIC_OPERATOR_NAME?.trim() || null,
    address: process.env.PUBLIC_OPERATOR_ADDRESS?.trim() || null,
    representative: process.env.PUBLIC_OPERATOR_REPRESENTATIVE?.trim() || null,
    email: z.email().max(254).safeParse(email).success && !/[?&#%]/.test(email) ? email : null,
  };
}

export type PublicOperator = ReturnType<typeof getPublicOperator>;
