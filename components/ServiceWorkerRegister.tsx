"use client";

import { useEffect } from "react";
import { registerAfterLoad } from "@/lib/serviceWorkerRegistration";

export default function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    // First control requires no navigation. Leave drafts and uploads in place.
    return registerAfterLoad();
  }, []);

  return null;
}
