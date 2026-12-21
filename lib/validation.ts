import { z } from "zod";

export { MAX_UPLOAD_BYTES, IMAGE_MIME_TYPES, AUDIO_MIME_TYPES } from "./mediaLimits";

export const uuidSchema = z.string().uuid("invalid_id");

export const memberTokenSchema = z
  .string()
  .regex(
    /^([0-9a-f]{48}|[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i,
    "invalid_token",
  );

export const uploadAuthSchema = z.object({
  memberId: uuidSchema,
  memberToken: memberTokenSchema,
});
