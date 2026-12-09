"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";

import { getAppDictionary } from "@/lib/app-i18n";
import { contentText } from "@/lib/clubs/content-i18n";
import { galleryErrorKind, galleryResponse } from "@/lib/clubs/gallery-client";
import {
  GalleryError, type GalleryCursor, type GalleryReviewPage, type GalleryReviewPhoto, type GallerySubmission,
} from "@/lib/clubs/gallery-contract";
import { galleryText } from "@/lib/clubs/gallery-i18n";
import type { Locale } from "@/lib/locales";

type ReviewPhoto = GalleryReviewPhoto | GallerySubmission;
type ReviewDecision = "approve" | "reject";

export function ClubGalleryReview({ clubId, userId, locale, moderator, version, onApproved }: {
  clubId: string;
  userId: string;
  locale: Locale;
  moderator: boolean;
  version: number;
  onApproved?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<GalleryReviewPage<ReviewPhoto> | null>(null);
  const [selected, setSelected] = useState<GalleryReviewPhoto | null>(null);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState(false);
  const [lastDecision, setLastDecision] = useState<ReviewDecision>();
  const request = useRef<AbortController>();
  const variant = moderator ? "review-queue" : "my-submissions";
  const endpoint = `/api/clubs/gallery?clubId=${clubId}`;
  const t = getAppDictionary(locale);
  const text = (key: Parameters<typeof galleryText>[1]) => galleryText(locale, key);

  const load = useCallback(async (cursor?: GalleryCursor) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setListError(false);
    setLoading(true);
    try {
      const query = new URLSearchParams({ variant });
      if (cursor) {
        query.set("beforeTime", cursor.time);
        query.set("beforeId", cursor.id);
      }
      const response = await fetch(`${endpoint}&${query}`, {
        cache: "no-store", headers: { "X-Gallery-Actor": userId }, signal: controller.signal,
      });
      const next = await galleryResponse<GalleryReviewPage<ReviewPhoto>>(response, userId);
      if (controller.signal.aborted) return;
      setPage(previous => {
        if (!cursor || !previous) return next;
        const known = new Set(previous.photos.map(photo => `${photo.kind}:${photo.id}`));
        return { ...next, photos: [...previous.photos, ...next.photos.filter(photo => !known.has(`${photo.kind}:${photo.id}`))] };
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      const kind = galleryErrorKind(error);
      if (kind === "auth" || kind === "access") {
        setSelected(null);
        setPage(null);
      }
      setListError(true);
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        request.current = undefined;
      }
    }
  }, [endpoint, userId, variant]);

  useEffect(() => {
    if (!open) return;
    void load();
    return () => request.current?.abort();
  }, [load, open, version]);

  return <details className="bike-app-gallery-upload" onToggle={event => {
    setOpen(event.currentTarget.open);
    if (!event.currentTarget.open) setSelected(null);
  }}>
    <summary>{text(moderator ? "reviewQueue" : "mySubmissions")}</summary>
    {open && <div className="bike-app-gallery-form">
      {listError && <p role="alert">{contentText(locale, "network")}</p>}
      {selected && moderator && <ReviewSelectedPhoto
        key={`${selected.kind}:${selected.id}`} photo={selected} endpoint={endpoint} userId={userId} locale={locale}
        onClose={() => setSelected(null)}
        onDecided={decision => {
          setSelected(null);
          setLastDecision(decision);
          if (decision === "approve") onApproved?.();
          void load();
        }} />}
      {lastDecision && <p role="status">{text(lastDecision === "approve" ? "approved" : "rejected")}</p>}
      {page?.photos.length ? <ul>
        {page.photos.map(photo => <li key={`${photo.kind}:${photo.id}`} className="bike-app-section-gap">
          <div>{photo.caption || text(photo.kind === "gallery" ? "photo" : "postPhoto")}</div>
          <div className="bike-app-muted">
            {text("uploader").replace("{name}", photo.uploader ?? contentText(locale, "deletedAuthor"))}
            {" · "}<time dateTime={photo.createdAt}>{new Date(photo.createdAt).toLocaleDateString(locale)}</time>
          </div>
          {moderator ? photo.own ? <p>{text("reviewByOther")}</p> : <button
            type="button" className="bike-app-button bike-app-button-secondary"
            disabled={Boolean(selected)} onClick={() => { setLastDecision(undefined); setSelected(photo); }}>{text("reviewOpen")}</button>
            : "status" in photo && <p>{text(photo.status === "pending" ? "pendingReview" : "rejected")}</p>}
        </li>)}
      </ul> : page && !listError && !loading && <p>{text(moderator ? "reviewEmpty" : "submissionsEmpty")}</p>}
      {loading && <p role="status">{text("loading")}</p>}
      {listError && <button type="button" className="bike-app-button bike-app-button-secondary"
        disabled={loading} onClick={() => void load()}>{t("common.retry")}</button>}
      {page?.next && !listError && <button type="button" className="bike-app-button bike-app-button-secondary"
        disabled={loading} onClick={() => void load(page.next ?? undefined)}>{text("more")}</button>}
    </div>}
  </details>;
}

function ReviewSelectedPhoto({ photo, endpoint, userId, locale, onClose, onDecided }: {
  photo: GalleryReviewPhoto;
  endpoint: string;
  userId: string;
  locale: Locale;
  onClose: () => void;
  onDecided: (decision: ReviewDecision) => void;
}) {
  const [image, setImage] = useState<string>();
  const [decoded, setDecoded] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [decisionFailed, setDecisionFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const operation = useRef<AbortController>();
  const text = (key: Parameters<typeof galleryText>[1]) => galleryText(locale, key);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ variant: "review-image", id: photo.id, kind: photo.kind });
    if (photo.postId) query.set("postId", photo.postId);
    let url: string | undefined;
    void (async () => {
      try {
        const response = await fetch(`${endpoint}&${query}`, {
          cache: "no-store", headers: { "X-Gallery-Actor": userId }, signal: controller.signal,
        });
        if (!response.ok) throw new GalleryError("unavailable");
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        if (blob.type !== "image/jpeg" || !blob.size) throw new GalleryError("unavailable");
        url = URL.createObjectURL(blob);
        setImage(url);
      } catch {
        if (!controller.signal.aborted) setImageFailed(true);
      }
    })();
    return () => {
      controller.abort();
      operation.current?.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [endpoint, photo.id, photo.kind, photo.postId, userId]);

  async function decide(decision: ReviewDecision) {
    if (operation.current || !decoded || imageFailed) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setDecisionFailed(false);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Gallery-Actor": userId },
        body: JSON.stringify({ type: "review", id: photo.id, kind: photo.kind, postId: photo.postId, decision }),
        cache: "no-store", signal: controller.signal,
      });
      await galleryResponse(response, userId);
      if (!controller.signal.aborted) onDecided(decision);
    } catch {
      if (!controller.signal.aborted) setDecisionFailed(true);
    } finally {
      if (!controller.signal.aborted) {
        operation.current = undefined;
        setBusy(false);
      }
    }
  }

  return <>
    {image && !imageFailed && <Image unoptimized src={image} alt={photo.caption || text("photo")}
      width={photo.width} height={photo.height} className="bike-app-gallery-full"
      onLoad={() => setDecoded(true)} onError={() => setImageFailed(true)} />}
    {!image && !imageFailed && <p role="status">{text("loading")}</p>}
    {imageFailed && <p role="alert">{text("unreadable")}</p>}
    {decisionFailed && <p role="alert">{contentText(locale, "network")}</p>}
    <div className="bike-app-actions">
      <button type="button" className="bike-app-button bike-app-button-secondary" disabled={busy}
        onClick={onClose}>{text("close")}</button>
      <button type="button" className="bike-app-button" disabled={busy || !decoded || imageFailed}
        onClick={() => void decide("approve")}>{text("approvePhoto")}</button>
      <button type="button" className="bike-app-button bike-app-button-danger" disabled={busy || !decoded || imageFailed}
        onClick={() => void decide("reject")}>{text("rejectPhoto")}</button>
    </div>
  </>;
}
