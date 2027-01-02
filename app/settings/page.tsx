"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import AppLoading from "@/components/AppLoading";
import { pageOrigin } from "@/lib/pageOrigin";

// Preserve old bookmarks and their known return path without a second member check.
export default function SettingsRedirect() {
  const router = useRouter();
  useEffect(() => {
    const origin = pageOrigin(new URLSearchParams(window.location.search));
    const query = origin.source === "members"
      ? (origin.parent ? "?from=members&membersFrom=" + origin.parent : "?from=members")
      : "";
    const target = window.location.hash === "#chat-background" ? "#chat-background" : "#settings";
    router.replace("/me" + query + target);
  }, [router]);
  return <AppLoading tone="profile" />;
}
