import { z } from "zod/mini";
import { IMAGE_MIME_TYPES, MAX_UPLOAD_BYTES } from "./mediaLimits";

// The browser only needs synchronous parsing. Keep the server's ZodError
// contract and credential schemas in validation.ts.
export const familyCodeSchema = z.string().check(
  z.trim(), z.toUpperCase(), z.regex(/^[A-Z0-9]{6,12}$/, "invalid_family_code"),
);

export const nicknameSchema = z.string().check(
  z.trim(), z.minLength(1, "nickname_required"), z.maxLength(20, "nickname_too_long"),
);

export const roleSchema = z.enum(["father", "mother", "child"]);
export const uuidSchema = z.uuid("invalid_id");

export const textMessageSchema = z.string().check(
  z.trim(), z.minLength(1, "message_empty"), z.maxLength(1000, "message_too_long"),
);

export const imageFileSchema = z.instanceof(File).check(
  z.refine((file) => file.size > 0 && file.size <= MAX_UPLOAD_BYTES, "image_too_large"),
  z.refine((file) => IMAGE_MIME_TYPES.includes(file.type as (typeof IMAGE_MIME_TYPES)[number]), "invalid_image_type"),
);

export const audioBlobSchema = z.instanceof(Blob).check(
  z.refine((blob) => blob.size > 0 && blob.size <= MAX_UPLOAD_BYTES, "audio_too_large"),
);
