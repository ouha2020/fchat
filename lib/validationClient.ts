export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
export const IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const AUDIO_MIME_TYPES = ["audio/webm", "audio/mp4", "audio/ogg"] as const;

// Synchronous browser checks only. API routes still parse untrusted input with Zod.
class InputError extends Error {
  readonly issues: { message: string }[];

  constructor(...messages: string[]) {
    super(messages.join(", "));
    this.issues = messages.map((message) => ({ message }));
  }
}

function schema<T>(parse: (value: unknown) => T) {
  return {
    parse,
    safeParse(value: unknown) {
      try {
        return { success: true, data: parse(value) } as const;
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        return { success: false, error } as const;
      }
    },
  };
}

function invalidString(value: unknown): string {
  const received = value === null ? "null"
    : Array.isArray(value) ? "array"
    : typeof value === "number" && !Number.isFinite(value) ? String(value)
    : typeof value === "object" && value.constructor?.name !== "Object" ? value.constructor?.name ?? "object"
    : typeof value;
  return "Invalid input: expected string, received " + received;
}

function string(value: unknown) {
  if (typeof value !== "string") throw new InputError(invalidString(value));
  return value;
}

function text(max: number, empty: string, tooLong: string) {
  return schema((value) => {
    if (typeof value !== "string") {
      // Zod also reports length violations for non-string array-like inputs.
      const length = (value as { length?: unknown } | null)?.length;
      const issues = [invalidString(value)];
      if (typeof length === "number" && length < 1) issues.push(empty);
      if (typeof length === "number" && length > max) issues.push(tooLong);
      throw new InputError(...issues);
    }
    const result = value.trim();
    if (!result) throw new InputError(empty);
    if (result.length > max) throw new InputError(tooLong);
    return result;
  });
}

export const nicknameSchema = text(20, "nickname_required", "nickname_too_long");
export const textMessageSchema = text(1000, "message_empty", "message_too_long");

export const familyCodeSchema = schema((value) => {
  const code = string(value).trim().toUpperCase();
  if (!/^[A-Z0-9]{6,12}$/.test(code)) throw new InputError("invalid_family_code");
  return code;
});

export const roleSchema = schema<"father" | "mother" | "child">((value) => {
  if (value === "father" || value === "mother" || value === "child") return value;
  throw new InputError('Invalid option: expected one of "father"|"mother"|"child"');
});

// Match Zod's UUID versions 1–8, Nil and Max. Legacy tokens only admit v1–5.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const uuidSchema = schema((value) => {
  const id = string(value);
  if (!uuid.test(id) && id !== "00000000-0000-0000-0000-000000000000" &&
      id !== "ffffffff-ffff-ffff-ffff-ffffffffffff") throw new InputError("invalid_id");
  return id;
});

export const memberTokenSchema = schema((value) => {
  const token = string(value);
  if (!/^([0-9a-f]{48}|[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.test(token)) {
    throw new InputError("invalid_token");
  }
  return token;
});

export const imageFileSchema = schema((file) => {
  if (!(file instanceof File)) throw new InputError("Invalid input");
  const issues: string[] = [];
  if (!(file.size > 0 && file.size <= MAX_UPLOAD_BYTES)) issues.push("image_too_large");
  if (!IMAGE_MIME_TYPES.some((type) => type === file.type)) issues.push("invalid_image_type");
  if (issues.length) throw new InputError(...issues);
  return file;
});

export const audioBlobSchema = schema((blob) => {
  if (!(blob instanceof Blob)) throw new InputError("Invalid input");
  if (!(blob.size > 0 && blob.size <= MAX_UPLOAD_BYTES)) throw new InputError("audio_too_large");
  return blob;
});
