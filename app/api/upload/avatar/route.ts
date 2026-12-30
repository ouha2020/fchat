import { uploadChatMedia } from "@/lib/mediaUploadServer";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return uploadChatMedia(request, "avatar");
}
