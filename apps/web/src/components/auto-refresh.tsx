"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Reloads the server data of the page every so often, so a live list stays current without a click. */
export function AutoRefresh({ seconds = 30 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => router.refresh(), seconds * 1000);
    return () => clearInterval(id);
  }, [router, seconds]);
  return null;
}
