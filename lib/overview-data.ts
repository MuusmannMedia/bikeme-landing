import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { allRideRows, AppDataError, normalizeRide } from "./app-data";
import type { OverviewActivity, OverviewClubUpdate, OverviewRide } from "./app-overview";
import { galleryRpc } from "./clubs/gallery-server";
import type { GalleryPhoto } from "./clubs/gallery-contract";
import { savedMeetingPlace } from "./clubs/meeting-place";

const pageSize = 200;

export async function listOverviewActivity(client: SupabaseClient, userId: string, now: Date): Promise<OverviewActivity[]> {
  // Four local calendar weeks need at most 28 days, plus room for zone differences.
  const cutoff = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const { data } = await allRideRows(offset => client.from("ride_history")
    .select("id,started_at,distance_km,duration_minutes").eq("owner_id", userId)
    .gte("started_at", cutoff).lte("started_at", now.toISOString())
    .order("started_at", { ascending: false }).order("id").range(offset, offset + pageSize - 1));
  return data.map(row => ({
    id: String(row.id), startedAt: String(row.started_at),
    distanceKm: row.distance_km == null ? null : Number(row.distance_km),
    durationMinutes: row.duration_minutes == null ? null : Number(row.duration_minutes)
  }));
}

export async function listOverviewClubs(client: SupabaseClient): Promise<Map<string, string>> {
  // The clubs SELECT policy only returns memberships for the current session.
  const { data } = await allRideRows(offset => client.from("clubs")
    .select("id,name").order("id").range(offset, offset + pageSize - 1));
  return new Map(data.map(row => [String(row.id), String(row.name)]));
}

export async function listOverviewRides(client: SupabaseClient, userId: string, now: Date): Promise<OverviewRide[]> {
  const projection = "id,club_id,host_id,type,status,visibility,title,start_time,expires_at,created_at,distance_km,meeting_address,max_participants,hotspot_id,participants(count),clubs(name)";
  const [rides, participants] = await Promise.all([
    allRideRows(offset => client.from("rides").select(projection)
      .eq("status", "ACTIVE").eq("type", "EVENT").is("club_closed_at", null)
      .gt("start_time", now.toISOString()).gt("expires_at", now.toISOString())
      .order("start_time").order("id").range(offset, offset + pageSize - 1)),
    allRideRows(offset => client.from("participants").select("ride_id").eq("user_id", userId)
      .in("status", ["joined", "checked_in", "active", "completed"])
      .order("ride_id").range(offset, offset + pageSize - 1))
  ]);
  const joined = new Set(participants.data.map(row => String(row.ride_id)));
  return rides.data.flatMap(row => {
    const club = row.clubs as { name?: string } | null;
    // In addition to ride RLS, require the related club to still be visible.
    if (row.club_id && typeof club?.name !== "string") return [];
    return [{ ...normalizeRide(row, null, joined), createdAt: String(row.created_at), clubName: club?.name ?? null }];
  });
}

export async function getOverviewMeetingPlace(client: SupabaseClient, ride: OverviewRide): Promise<string | null> {
  const address = savedMeetingPlace(ride.meetingAddress);
  if (!ride.hotspotId) return address;
  const { data } = await client.from("ride_hotspots").select("name").eq("id", ride.hotspotId).maybeSingle();
  return savedMeetingPlace(data?.name ?? null) ?? address;
}

async function listOverviewPosts(client: SupabaseClient): Promise<OverviewClubUpdate[]> {
  // The live post RLS filters removed posts, blocked authors and revoked memberships.
  const { data, error } = await client.from("club_posts")
    .select("id,club_id,body,created_at,clubs!inner(name)").is("deleted_at", null)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(5);
  if (error || !data) throw new AppDataError("LOAD_FAILED");
  const rows = data as unknown as { id: string; club_id: string; body: string; created_at: string; clubs: { name: string } }[];
  return rows.map(row => ({
    kind: "post", id: row.id, clubId: row.club_id, clubName: row.clubs.name,
    createdAt: row.created_at, text: row.body.trim().replace(/\s+/gu, " ")
  }));
}

async function listOverviewPhotos(client: SupabaseClient, clubs: Map<string, string>) {
  const memberships = [...clubs];
  const updates: OverviewClubUpdate[] = [];
  let failed = false;

  // Keep the existing approved-photo RPC and bound concurrent requests.
  for (let offset = 0; offset < memberships.length; offset += 6) {
    const results = await Promise.allSettled(memberships.slice(offset, offset + 6).map(async ([clubId, clubName]) => {
      const { items } = await galleryRpc<{ items: GalleryPhoto[] }>(client, "club_gallery_page", {
        p_club: clubId, p_before_time: null, p_before_id: null
      });
      return items.slice(0, 5).map((photo): OverviewClubUpdate => ({
        kind: "photo", id: photo.id, clubId, clubName, text: photo.caption, createdAt: photo.createdAt
      }));
    }));
    for (const result of results) {
      if (result.status === "fulfilled") updates.push(...result.value);
      else failed = true;
    }
  }
  return { updates, failed };
}

export async function loadOverviewClubNews(client: SupabaseClient) {
  const clubs = await listOverviewClubs(client);
  if (!clubs.size) return { count: 0, updates: [], failed: false };
  const [posts, photos] = await Promise.allSettled([listOverviewPosts(client), listOverviewPhotos(client, clubs)]);
  return {
    count: clubs.size,
    updates: [
      ...(posts.status === "fulfilled" ? posts.value : []),
      ...(photos.status === "fulfilled" ? photos.value.updates : [])
    ].filter(item => clubs.has(item.clubId)),
    failed: posts.status === "rejected" || photos.status === "rejected" || photos.value.failed
  };
}
