import { useCallback, useEffect, useRef, useState } from "react";
import { useCsrf } from "~/lib/auth/CsrfForm";
import { useProtectedSession } from "~/lib/auth/ProtectedSession";
import { resourceFetch } from "~/lib/auth/response.client";
import type { ErrorKind, UiError } from "~/lib/api/types";
import {
  galleryImage,
  galleryImageUrl,
  galleryPage,
  galleryTypes,
  maxGalleryUpload,
  refreshFirstPage,
  type GalleryPage,
} from "./model";

export type UploadProblem = "type" | "size" | "full" | "failed";
export interface UploadFailure {
  name: string;
  problem: UploadProblem;
}

async function errorKind(response: Response): Promise<ErrorKind> {
  const value = (await response.json().catch(() => null)) as {
    error?: UiError;
  } | null;
  return value?.error?.kind ?? "unexpected";
}

export function useGallery(first: GalleryPage) {
  const { token } = useCsrf();
  const scope = useProtectedSession()?.signal;
  const [state, setState] = useState({
    base: first,
    items: first.items,
    nextCursor: first.nextCursor,
    total: first.total,
  });
  if (state.base !== first)
    setState({ base: first, ...refreshFirstPage(state, first) });

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const [progress, setProgress] = useState<{
    done: number;
    count: number;
  } | null>(null);
  const [failures, setFailures] = useState<UploadFailure[]>([]);
  const busy = useRef({ page: false, upload: false });
  const lifetime = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);
  const signal = useCallback(() => {
    const own = lifetime.current!.signal;
    return scope ? AbortSignal.any([own, scope]) : own;
  }, [scope]);

  const { nextCursor } = state;
  const loadMore = useCallback(async () => {
    if (!nextCursor || busy.current.page) return;
    busy.current.page = true;
    setLoading(true);
    setError(null);
    const active = signal();
    try {
      const response = await resourceFetch(
        `/resources/gallery?${new URLSearchParams({ cursor: nextCursor })}`,
        { signal: active },
      );
      if (!response.ok) throw new Error("Page unavailable");
      const page = galleryPage(await response.json());
      setState((prev) => {
        // The list was replaced meanwhile; this page may no longer follow it.
        if (prev.nextCursor !== nextCursor) return prev;
        const known = new Set(prev.items.map((item) => item.id));
        return {
          ...prev,
          items: [
            ...prev.items,
            ...page.items.filter((item) => !known.has(item.id)),
          ],
          nextCursor: page.nextCursor,
          total: page.total,
        };
      });
    } catch {
      if (!active.aborted) setError({ kind: "unavailable" });
    } finally {
      busy.current.page = false;
      if (!active.aborted) setLoading(false);
    }
  }, [nextCursor, signal]);

  /** Uploads one file at a time; the backend decodes images one by one anyway. */
  async function upload(files: File[]) {
    if (files.length === 0 || busy.current.upload) return;
    if (!token) {
      setError({ kind: "csrfInvalid" });
      return;
    }
    busy.current.upload = true;
    setError(null);
    setFailures([]);
    const active = signal();
    const fail = (file: File, problem: UploadProblem) =>
      setFailures((prev) => [...prev, { name: file.name, problem }]);
    try {
      for (const [done, file] of files.entries()) {
        setProgress({ done, count: files.length });
        if (!galleryTypes.includes(file.type)) {
          fail(file, "type");
          continue;
        }
        if (file.size > maxGalleryUpload) {
          fail(file, "size");
          continue;
        }
        const form = new FormData();
        form.set("file", file);
        try {
          const response = await resourceFetch("/resources/gallery", {
            method: "POST",
            headers: { "X-CSRF-TOKEN": token },
            body: form,
            signal: active,
          });
          if (!response.ok) {
            const kind = await errorKind(response);
            if (kind === "unauthenticated" || kind === "csrfInvalid") {
              setError({ kind });
              return;
            }
            fail(
              file,
              response.status === 413
                ? "size"
                : kind === "galleryFull"
                  ? "full"
                  : "failed",
            );
            if (kind === "galleryFull") return;
            continue;
          }
          const image = galleryImage((await response.json()).image);
          setState((prev) =>
            prev.items.some((item) => item.id === image.id)
              ? prev
              : {
                  ...prev,
                  items: [image, ...prev.items],
                  total: prev.total + 1,
                },
          );
        } catch {
          if (active.aborted) return;
          fail(file, "failed");
        }
      }
    } finally {
      busy.current.upload = false;
      if (!active.aborted) setProgress(null);
    }
  }

  /** Returns an error, or null once the image is gone. */
  async function remove(id: string): Promise<UiError | null> {
    if (!token) return { kind: "csrfInvalid" };
    const active = signal();
    try {
      const response = await resourceFetch(galleryImageUrl(id), {
        method: "DELETE",
        headers: { "X-CSRF-TOKEN": token },
        signal: active,
      });
      // Already deleted elsewhere, or a retry after a lost response.
      if (!response.ok && response.status !== 404)
        return { kind: await errorKind(response) };
    } catch {
      return { kind: active.aborted ? "cancelled" : "network" };
    }
    setState((prev) => {
      const items = prev.items.filter((item) => item.id !== id);
      return { ...prev, items, total: Math.max(items.length, prev.total - 1) };
    });
    return null;
  }

  return {
    items: state.items,
    total: state.total,
    more: nextCursor ? loadMore : null,
    loading,
    error,
    progress,
    failures,
    upload,
    remove,
  };
}
