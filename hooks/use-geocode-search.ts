"use client";

import { useEffect, useState } from "react";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import type { LocationSuggestion } from "@/lib/types";

const cache = new Map<string, LocationSuggestion[]>();

export function useGeocodeSearch(query: string, enabled = true) {
  const key = query.trim().toLowerCase();
  const settled = useDebouncedValue(key, 300);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; attempt: number; error: boolean } | null>(null);
  useEffect(() => {
    if (!enabled || key !== settled || cache.has(key)) return;
    const controller = new AbortController();
    async function search() {
      try {
        const response = await fetch("/api/geocode", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: key }), signal: controller.signal,
        });
        if (!response.ok) throw new Error("Search unavailable");
        const places: LocationSuggestion[] = await response.json();
        if (controller.signal.aborted) return;
        cache.set(key, places);
        setResult({ key, attempt, error: false });
      } catch {
        if (!controller.signal.aborted) setResult({ key, attempt, error: true });
      }
    }
    void search();
    return () => controller.abort();
  }, [enabled, key, settled, attempt]);
  const places = enabled ? cache.get(key) : undefined;
  const error = enabled && !places && result?.key === key && result?.attempt === attempt && result.error;
  return {
    suggestions: places ?? [], error,
    isLoading: enabled && !places && !error,
    retry: () => setAttempt((current) => current + 1),
  };
}
