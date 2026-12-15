import { useEffect, useRef, useState } from "react";
import { useCsrf } from "~/lib/auth/CsrfForm";
import { resourceFetch } from "~/lib/auth/response.client";
import type { ChatImage } from "../types/chat";
import {
  discardImage,
  ImageUploadError,
  maxImagesPerMessage,
  prepareImage,
  uploadImage,
} from "../images";

export interface Attachment {
  key: string;
  /** Local object URL, shown until the message is sent. */
  preview: string;
  image?: ChatImage;
}

type Drafts = Record<string, Attachment[]>;
export type AttachmentError = ImageUploadError["kind"] | "limit";

/**
 * Images attached to the composer, kept per conversation like the text draft. Each file uploads as soon as it is
 * chosen, so sending only names the uploaded ids.
 */
export function useImageAttachments(conversationId: string) {
  const { token } = useCsrf();
  const [drafts, setDrafts] = useState<Drafts>({});
  // Errors belong to the conversation they happened in, like the drafts.
  const [failure, setFailure] = useState<{
    conversationId: string;
    kind: AttachmentError | null;
  } | null>(null);
  const error =
    failure?.conversationId === conversationId ? failure.kind : null;
  const setError = (kind: AttachmentError | null, target = conversationId) =>
    setFailure({ conversationId: target, kind });
  const uploads = useRef(new Map<string, AbortController>());
  // Queue across selections too, so drop/paste cannot race a still-running upload.
  const queue = useRef(Promise.resolve());
  const previews = useRef(new Set<string>());
  const attachments = drafts[conversationId] ?? [];

  useEffect(() => {
    const active = uploads.current;
    const urls = previews.current;
    return () => {
      for (const controller of active.values()) controller.abort();
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, []);

  function update(
    target: string,
    change: (items: Attachment[]) => Attachment[],
  ) {
    setDrafts((current) => ({
      ...current,
      [target]: change(current[target] ?? []),
    }));
  }

  function release(item: Attachment) {
    URL.revokeObjectURL(item.preview);
    previews.current.delete(item.preview);
  }

  function add(files: Iterable<File>) {
    const target = conversationId;
    const chosen = [...files];
    if (chosen.length === 0) return;
    if (!token) {
      setError("csrfInvalid");
      return;
    }
    const free = maxImagesPerMessage - attachments.length;
    setError(chosen.length > free ? "limit" : null);
    for (const file of chosen.slice(0, Math.max(0, free))) {
      const key = crypto.randomUUID();
      const preview = URL.createObjectURL(file);
      previews.current.add(preview);
      const controller = new AbortController();
      uploads.current.set(key, controller);
      update(target, (items) => [...items, { key, preview }]);
      queue.current = queue.current.then(async () => {
        try {
          if (controller.signal.aborted) return;
          const prepared = await prepareImage(file);
          if (controller.signal.aborted) return;
          const image = await uploadImage(
            target,
            prepared,
            token,
            controller.signal,
            resourceFetch,
          );
          if (controller.signal.aborted) {
            discardImage(target, image.id, token, resourceFetch);
            return;
          }
          update(target, (items) =>
            items.map((item) => (item.key === key ? { ...item, image } : item)),
          );
        } catch (caught) {
          if (controller.signal.aborted) return;
          setError(
            caught instanceof ImageUploadError ? caught.kind : "unexpected",
            target,
          );
          update(target, (items) => {
            const failed = items.find((item) => item.key === key);
            if (failed) release(failed);
            return items.filter((item) => item.key !== key);
          });
        } finally {
          uploads.current.delete(key);
        }
      });
    }
  }

  function remove(key: string) {
    const item = attachments.find((entry) => entry.key === key);
    if (!item) return;
    uploads.current.get(key)?.abort();
    if (item.image && token)
      discardImage(conversationId, item.image.id, token, resourceFetch);
    release(item);
    setError(null);
    update(conversationId, (items) =>
      items.filter((entry) => entry.key !== key),
    );
  }

  /** After a successful send: the server now owns the images, so only local previews are dropped. */
  function clear(target: string, sent: readonly string[]) {
    update(target, (items) => {
      const kept = items.filter(
        (item) => !item.image || !sent.includes(item.image.id),
      );
      for (const item of items) if (!kept.includes(item)) release(item);
      return kept;
    });
  }

  const ready = attachments.flatMap((item) =>
    item.image ? [item.image.id] : [],
  );
  return {
    attachments,
    ready,
    uploading: attachments.some((item) => !item.image),
    full: attachments.length >= maxImagesPerMessage,
    error,
    add,
    remove,
    clear,
  };
}
