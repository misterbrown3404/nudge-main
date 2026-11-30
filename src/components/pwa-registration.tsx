"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

export function PwaRegistration() {
  const pathname = usePathname();
  useEffect(() => {
    if (pathname === "/admin" || pathname.startsWith("/admin/")) return;
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(error => {
      console.error("Nudge offline support could not be registered.", error);
    });
  }, [pathname]);

  return null;
}
