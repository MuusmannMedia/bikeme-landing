import { NextRequest, NextResponse } from "next/server";

import { validateContent, validateReportDetail } from "@/lib/clubs/content-contract";
import {
  GalleryError, galleryLimits, parseGalleryViewSize,
  type GalleryPhoto, type GalleryDiscussion, type GalleryErrorCode, type GalleryReviewPhoto, type GallerySubmission,
} from "@/lib/clubs/gallery-contract";
import { fitGalleryPhotoForView } from "@/lib/clubs/gallery-normalize";
import { galleryBody, galleryRpc, saveGalleryUpload } from "@/lib/clubs/gallery-server";
import { isClubRequestOrigin } from "@/lib/clubs/request-origin";
import { isClubId, type ClubRole } from "@/lib/clubs/types";
import { preventAuthCaching } from "@/lib/supabase/proxy";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const status: Record<GalleryErrorCode, number> = {
  auth: 401, access: 403, invalid: 400, image: 422, size: 413, quota: 429,
  capacity: 413, conflict: 409, busy: 409, unavailable: 404, uploadUnavailable: 503, network: 503, contentRejected: 422,
};
const json = (body: object, code = 200) => preventAuthCaching(NextResponse.json(body, { status: code }));
function failure(error: unknown) {
  const kind = error instanceof GalleryError ? error.kind : "network";
  return json({ error: kind }, status[kind]);
}

async function context(request: NextRequest) {
  const clubId = request.nextUrl.searchParams.get("clubId") ?? "";
  if (!isClubId(clubId)) throw new GalleryError("invalid");
  const client = await createClient();
  const { data, error } = await client.auth.getUser();
  if (error && ![400, 401, 403].includes(error.status ?? 401)) throw new GalleryError("network");
  if (!data.user) throw new GalleryError("auth");
  return { client, userId: data.user.id, clubId };
}

function cursor(query: URLSearchParams) {
  const time = query.get("beforeTime");
  const id = query.get("beforeId");
  if (Boolean(time) !== Boolean(id) ||
      (time && (time.length > 45 || !Number.isFinite(Date.parse(time)))) ||
      (id && !isClubId(id))) throw new GalleryError("invalid");
  return { p_before_time: time, p_before_id: id };
}

function reviewTarget(clubId: string, id: string, kind: unknown, postId: unknown) {
  if (!isClubId(id)) throw new GalleryError("invalid");
  if (kind === "gallery" && postId === null) return { p_club: clubId, p_photo: id, p_kind: kind, p_post: null };
  if ((kind === "post_attachment" || kind === "post_image") && typeof postId === "string" && isClubId(postId)) {
    return { p_club: clubId, p_photo: id, p_kind: kind, p_post: postId };
  }
  throw new GalleryError("invalid");
}

export async function GET(request: NextRequest) {
  const start = performance.now();
  try {
    const { client, userId, clubId } = await context(request);
    const sessionMs = performance.now() - start;
    const query = request.nextUrl.searchParams;
    const id = query.get("id");
    const variant = query.get("variant");
    const reviewPage = variant === "review-queue" || variant === "my-submissions";
    if ((reviewPage || variant === "review-image") && request.headers.get("x-gallery-actor") !== userId) {
      throw new GalleryError("auth");
    }
    if (reviewPage) {
      if (id) throw new GalleryError("invalid");
      const { items } = await galleryRpc<{ items: (GalleryReviewPhoto | GallerySubmission)[] }>(
        client, variant === "review-queue" ? "club_gallery_review_queue" : "club_gallery_my_submissions_page",
        { p_club: clubId, ...cursor(query) },
      );
      const photos = items.slice(0, galleryLimits.page);
      const tail = photos.at(-1);
      return json({ userId, photos, next: tail && items.length > photos.length ? { time: tail.createdAt, id: tail.id } : null });
    }
    if (variant === "discussion") {
      if (!id || !isClubId(id)) throw new GalleryError("invalid");
      const { liked, likeCount, comments: rows } = await galleryRpc<Omit<GalleryDiscussion, "next">>(
        client, "club_gallery_discussion", { p_club: clubId, p_photo: id, ...cursor(query) },
      );
      const comments = rows.slice(0, galleryLimits.commentsPerPage);
      const tail = comments.at(-1);
      const next = tail && rows.length > comments.length ? { time: tail.createdAt, id: tail.id } : null;
      return json({ userId, liked, likeCount, comments, next });
    }
    if (id || variant) {
      if (!id || !isClubId(id) || !["thumbnail", "full", "evidence", "review-image"].includes(variant ?? "")) throw new GalleryError("invalid");
      const expectedActor = request.headers.get("x-gallery-actor");
      if (expectedActor !== null && expectedActor !== userId) throw new GalleryError("auth");
      const view = query.get("view");
      if (view !== null && variant !== "full") throw new GalleryError("invalid");
      const size = view === null ? null : parseGalleryViewSize(view);
      const rpcAt = performance.now();
      let encoded: string;
      if (variant === "review-image") {
        encoded = await galleryRpc<string>(client, "club_gallery_review_image", {
          ...reviewTarget(clubId, id, query.get("kind"), query.get("postId")), p_thumbnail: false,
        });
      } else if (variant === "evidence") {
        encoded = await galleryRpc<string>(client, "club_gallery_evidence", { p_club: clubId, p_report: id });
      } else {
        encoded = await galleryRpc<string>(client, "club_gallery_image", {
          p_club: clubId, p_photo: id, p_thumbnail: variant === "thumbnail",
        });
      }
      if (!encoded) throw new GalleryError("unavailable");
      const rpcMs = performance.now() - rpcAt;
      const imageAt = performance.now();
      const original = Buffer.from(encoded, "base64");
      const format = query.get("format") === "avif" ? "avif" : "webp";
      const image = size ? await fitGalleryPhotoForView(original, size, format) : { bytes: original, mime: "image/jpeg" };
      const imageMs = performance.now() - imageAt;
      const timings = [sessionMs, rpcMs, imageMs].map(value => value.toFixed(2));
      return preventAuthCaching(new NextResponse(new Uint8Array(image.bytes), {
        headers: {
          "Content-Type": image.mime, "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin",
          ...(variant === "full" && process.env.BIKE_ME_GALLERY_TIMING === "1" ? {
            "Server-Timing": `session;dur=${timings[0]}, membership_read;dur=${timings[1]}, image;dur=${timings[2]}`,
          } : {}),
        },
      }));
    }

    const [{ items: rows, role }, { data: profile, error: profileError }] = await Promise.all([
      galleryRpc<{ items: GalleryPhoto[]; role: ClubRole }>(client, "club_gallery_page", {
        p_club: clubId, ...cursor(query),
      }),
      client.from("clubs").select("profile_revision,cover_path,logo_path").eq("id", clubId).maybeSingle(),
    ]);
    if (profileError) throw new GalleryError("network");
    if (!profile) throw new GalleryError("access");
    const photos = rows.slice(0, galleryLimits.page);
    const tail = photos.at(-1);
    return json({
      userId, role, photos, profileRevision: profile.profile_revision,
      imageShape: profile.cover_path ? "cover" : profile.logo_path ? "logo" : "none",
      next: tail && rows.length > photos.length ? { time: tail.createdAt, id: tail.id } : null });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest) {
  if (!isClubRequestOrigin(request.headers.get("origin"), request.headers.get("x-forwarded-host") ?? request.headers.get("host"),
    request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.slice(0, -1))) return failure(new GalleryError("access"));
  try {
    const { client, userId, clubId } = await context(request);
    // A delayed request from a prior account must never upload or report as the new account.
    if (request.headers.get("x-gallery-actor") !== userId) throw new GalleryError("auth");
    const mime = request.headers.get("content-type") ?? "";
    if (mime.startsWith("multipart/form-data;")) {
      await saveGalleryUpload(request, client, userId, clubId, mime, "web");
    } else if (mime.startsWith("application/json")) {
      const body = await galleryBody(request, 12_000);
      const command = await new Response(body).json().catch(() => null);
      if (!command || typeof command.id !== "string" || !isClubId(command.id)) throw new GalleryError("invalid");
      const target = { p_club: clubId, p_photo: command.id };
      if (command.type === "review") {
        if (command.decision !== "approve" && command.decision !== "reject") throw new GalleryError("invalid");
        await galleryRpc(client, "club_gallery_review_photo", {
          ...reviewTarget(clubId, command.id, command.kind, command.postId), p_decision: command.decision,
        });
      } else if (command.type === "remove") await galleryRpc(client, "club_gallery_remove", target);
      else if (command.type === "like") {
        if (typeof command.liked !== "boolean") throw new GalleryError("invalid");
        await galleryRpc(client, "club_gallery_set_like", { ...target, p_liked: command.liked });
      } else if (command.type === "comment" || command.type === "removeComment") {
        if (typeof command.commentId !== "string" || !isClubId(command.commentId)) throw new GalleryError("invalid");
        const comment = { ...target, p_comment: command.commentId };
        if (command.type === "comment") {
          let text: string;
          try { text = validateContent(command.body, "comment"); } catch { throw new GalleryError("invalid"); }
          await galleryRpc(client, "club_gallery_add_comment", { ...comment, p_body: text });
        } else await galleryRpc(client, "club_gallery_remove_comment", comment);
      } else if (command.type === "report" || command.type === "reportComment") {
        if (!["club", "bikeMe"].includes(command.destination) || !["spam", "harassment", "unsafe", "other"].includes(command.reason)) {
          throw new GalleryError("invalid");
        }
        let detail: string;
        try { detail = validateReportDetail(command.detail); } catch { throw new GalleryError("invalid"); }
        const report = { ...target, p_destination: command.destination, p_reason: command.reason, p_detail: detail };
        if (command.type === "reportComment") {
          if (typeof command.commentId !== "string" || !isClubId(command.commentId)) throw new GalleryError("invalid");
          await galleryRpc(client, "club_gallery_report_comment", { ...report, p_comment: command.commentId });
        } else await galleryRpc(client, "club_gallery_report", report);
      } else throw new GalleryError("invalid");
    } else throw new GalleryError("invalid");
    return json({ ok: true, userId });
  } catch (error) {
    return failure(error);
  }
}
