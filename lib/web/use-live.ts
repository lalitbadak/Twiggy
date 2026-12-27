"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, messageOf } from "./api";

export const LIVE_MS = 5000;

/**
 * Data from the API. With `poll`, it is fetched again every 5 s while the tab is visible, so a
 * change made by Genie, another tab or an MCP client shows up.
 */
export function useLive<T>(path: string, { poll = true }: { poll?: boolean } = {}) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const latest = useRef(0);

  /** Only the newest request's answer is kept, so a slow poll can't undo a change. */
  const refresh = useCallback(async () => {
    const ticket = ++latest.current;
    try {
      const next = await api<T>(path);
      if (ticket !== latest.current) return;
      setData(next);
      setError(undefined);
    } catch (failure) {
      if (ticket === latest.current) setError(messageOf(failure));
    }
  }, [path]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const visible = () => document.visibilityState === "visible";
    /** Fetches, then waits 5 s before the next one, so slow requests never pile up. */
    async function tick(first = false) {
      if (first || visible()) await refresh();
      if (poll && !stopped) timer = setTimeout(() => void tick(), LIVE_MS);
    }
    const wake = () => {
      if (poll && visible()) void refresh();
    };
    timer = setTimeout(() => void tick(true), 0);
    document.addEventListener("visibilitychange", wake);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [refresh, poll]);

  return { data, error, refresh };
}

export type Live<T> = ReturnType<typeof useLive<T>>;

/** The time now, moved on again when `until` passes, so what expires then can be hidden. */
export function useClock(until: string | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    const wait = Math.max(0, Date.parse(until) - Date.now());
    const timer = setTimeout(() => setNow(Date.now()), wait);
    return () => clearTimeout(timer);
  }, [until]);
  return now;
}
