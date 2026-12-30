import {
  detectBrowserLanguage,
  translate,
  type Language,
  type TranslationKey,
} from "@/lib/i18n";

const ERROR_MAP: Record<string, TranslationKey> = {
  consent_required: "safetyOwnerRequired",
  consent_unavailable: "safetyUnavailable",
  guardian_code_invalid: "safetyCodeError",
  protected_identity: "safetyProtected",
  join_family_failed: "safetyUnavailable",
  family_name_required: "error_family_name_required",
  admin_password_too_short: "error_admin_password_too_short",
  nickname_required: "error_nickname_required",
  invalid_role: "error_invalid_role",
  family_code_required: "error_family_code_required",
  invalid_family_code: "error_invalid_family_code",
  rate_limited: "error_rate_limited",
  family_not_found: "error_family_not_found",
  join_disabled: "error_join_disabled",
  nickname_taken: "error_nickname_taken",
  unauthorized: "error_unauthorized",
  not_admin: "error_not_admin",
  invalid_admin_password: "error_invalid_admin_password",
  member_not_found: "error_member_not_found",
  last_admin_cannot_leave: "error_last_admin_cannot_leave",
  cannot_remove_self: "error_cannot_remove_self",
  invalid_message_type: "error_invalid_message_type",
  invalid_effect_id: "error_invalid_effect_id",
  message_not_found: "error_message_not_found",
  important_notification_not_found: "error_important_notification_not_found",
  cannot_delete_system: "error_cannot_delete_system",
  not_allowed: "error_not_allowed",
  cannot_whisper_self: "error_cannot_whisper_self",
  private_message_not_allowed: "error_private_message_not_allowed",
  schedule_title_required: "error_schedule_title_required",
  schedule_title_too_long: "error_schedule_title_too_long",
  invalid_schedule_type: "error_invalid_schedule_type",
  invalid_schedule_visibility: "error_invalid_schedule_visibility",
  invalid_schedule_time: "error_invalid_schedule_time",
  invalid_schedule_range: "error_invalid_schedule_range",
  invalid_schedule_status: "error_invalid_schedule_status",
  schedule_item_not_found: "error_schedule_item_not_found",
  invalid_schedule_scope: "error_invalid_schedule_scope",
  invalid_schedule_filter: "error_invalid_schedule_filter",
  invalid_schedule_search: "error_invalid_schedule_search",
  schedule_comment_required: "error_schedule_comment_required",
  schedule_comment_too_long: "error_schedule_comment_too_long",
  schedule_comment_not_found: "error_schedule_comment_not_found",
  invalid_schedule_response: "error_invalid_schedule_response",
  schedule_response_note_too_long: "error_schedule_response_note_too_long",
  schedule_reminder_not_found: "error_schedule_reminder_not_found",
  schedule_reminder_not_allowed: "error_schedule_reminder_not_allowed",
  schedule_reminder_not_configured: "error_schedule_reminder_not_configured",
  invalid_schedule_reminder_offset: "error_invalid_schedule_reminder_offset",
  invalid_schedule_snooze_minutes: "error_invalid_schedule_snooze_minutes",
  keeper_request_required: "error_keeper_request_required",
  keeper_request_too_long: "error_keeper_request_too_long",
  invalid_keeper_request_type: "error_invalid_keeper_request_type",
  invalid_keeper_visibility: "error_invalid_keeper_visibility",
  invalid_assistant_card_type: "error_invalid_assistant_card_type",
  assistant_card_title_required: "error_assistant_card_title_required",
  assistant_card_title_too_long: "error_assistant_card_title_too_long",
  assistant_card_summary_too_long: "error_assistant_card_summary_too_long",
  assistant_card_not_found: "error_assistant_card_not_found",
  assistant_card_not_allowed: "error_assistant_card_not_allowed",
  assistant_card_not_pending: "error_assistant_card_not_pending",
  assistant_card_expired: "error_assistant_card_expired",
  assistant_target_required: "error_assistant_target_required",
  assistant_target_not_allowed: "error_assistant_target_not_allowed",
  schedule_context_text_required: "error_schedule_context_text_required",
  schedule_context_text_too_long: "error_schedule_context_text_too_long",
  schedule_context_recipient_required: "error_schedule_context_recipient_required",
  schedule_context_event_not_found: "error_schedule_context_event_not_found",
  schedule_context_event_not_deletable: "error_schedule_context_event_not_deletable",
  invalid_schedule_context_event_type: "error_invalid_schedule_context_event_type",
  invalid_schedule_context_visibility: "error_invalid_schedule_context_visibility",
  family_code_expired: "error_family_code_expired",
  family_code_used: "error_family_code_used",
  family_code_not_verified: "error_family_code_not_verified",
  account_already_has_family: "error_account_already_has_family",
  email_required: "error_email_required",
  invalid_email: "error_invalid_email",
  registration_invite_required: "error_registration_invite_required",
  password_required: "error_password_required",
  password_too_short: "error_password_too_short",
  email_registered: "error_email_registered",
  email_send_failed: "error_email_send_failed",
  owner_required: "error_owner_required",
  invalid_credentials: "error_invalid_credentials",
  password_requirement: "error_password_requirement",
  auth_network_error: "errorFallback",
  geolocation_unsupported: "error_geolocation_unsupported",
  recording_unsupported: "error_recording_unsupported",
  media_recorder_unsupported: "error_media_recorder_unsupported",
  image_too_large: "chatImageTooLarge",
  audio_too_large: "chatAudioTooLarge",
  invalid_image_type: "error_invalid_image_type",
  invalid_audio_type: "error_invalid_audio_type",
  invalid_avatar_url: "error_invalid_avatar_url",
  avatar_upload_failed: "error_avatar_upload_failed",
  invalid_location: "error_invalid_location",
  invalid_album_image: "error_invalid_album_image",
  invalid_image_url: "error_invalid_image_type",
  invalid_audio_url: "error_invalid_audio_type",
  message_too_long: "error_message_too_long",
  request_timeout: "chatLoadFailed",
  session_restore_timeout: "chatLoadFailed",
  chat_bootstrap_timeout: "chatLoadFailed",
};

const NETWORK_ERROR_MESSAGES: Record<Language, string> = {
  zh: "\u6682\u65f6\u65e0\u6cd5\u8fde\u63a5\u670d\u52a1\uff0c\u8bf7\u68c0\u67e5\u7f51\u7edc\u540e\u91cd\u8bd5\u3002",
  ja: "\u73fe\u5728\u30b5\u30fc\u30d3\u30b9\u306b\u63a5\u7d9a\u3067\u304d\u307e\u305b\u3093\u3002\u901a\u4fe1\u74b0\u5883\u3092\u78ba\u8a8d\u3057\u3066\u3001\u3082\u3046\u4e00\u5ea6\u304a\u8a66\u3057\u304f\u3060\u3055\u3044\u3002",
  en: "Unable to connect right now. Check your connection and try again.",
};

const UPLOAD_ERROR_MESSAGES: Record<Language, Record<string, string>> = {
  zh: {
    upload_timeout: "上传超时，请检查网络后重试。",
    upload_failed: "上传失败，请稍后重试。",
    upload_cancelled: "上传已取消。",
  },
  ja: {
    upload_timeout: "アップロードがタイムアウトしました。通信環境を確認して再試行してください。",
    upload_failed: "アップロードできませんでした。もう一度お試しください。",
    upload_cancelled: "アップロードをキャンセルしました。",
  },
  en: {
    upload_timeout: "Upload timed out. Check your connection and try again.",
    upload_failed: "Upload failed. Please try again.",
    upload_cancelled: "Upload cancelled.",
  },
};

function getErrorMessage(message: unknown): string {
  if (typeof message === "string") return message;
  if (message instanceof Error) return message.message;
  if (message && typeof message === "object" && "message" in message) {
    return String(message.message ?? "");
  }
  return String(message ?? "");
}

export function isNetworkError(error: unknown): boolean {
  const raw = getErrorMessage(error).trim().toLowerCase();
  return (
    raw.includes("failed to fetch") ||
    raw.includes("networkerror when attempting to fetch resource") ||
    raw.includes("network request failed") ||
    raw === "load failed" ||
    raw === "typeerror: load failed" ||
    raw === "fetch failed" ||
    raw === "typeerror: fetch failed" ||
    raw === "network_offline"
  );
}

export function humanizeError(message: unknown, language?: Language): string {
  const lang = language ?? detectBrowserLanguage();
  if (!message) return translate(lang, "errorFallback");
  if (isNetworkError(message)) return NETWORK_ERROR_MESSAGES[lang];
  const raw = getErrorMessage(message);
  if (UPLOAD_ERROR_MESSAGES[lang][raw]) return UPLOAD_ERROR_MESSAGES[lang][raw];

  for (const key of Object.keys(ERROR_MAP)) {
    if (raw.includes(key)) return translate(lang, ERROR_MAP[key]);
  }
  return raw;
}
