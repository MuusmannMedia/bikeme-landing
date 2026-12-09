import type { RideHistorySummary, RideInterest, RideInvite, RiderConnection, RideSummary } from "./app-model";

import { getStatusWeek } from "./app-status";
import { isCurrentRideInvite } from "./ride-requests";

export const overviewRecentRideLimit = 5;

export function selectPendingReceivedInvites(invites: RideInvite[]): RideInvite[] {
  return invites.filter((invite) => (
    invite.direction === "received" && isCurrentRideInvite(invite)
  ));
}

export function selectPendingReceivedInterest(interests: RideInterest[]): RideInterest[] {
  return interests.filter((item) => (
    item.direction === "received" && item.responseStatus === "pending" && !item.expired
  ));
}

export function selectAcceptedConnections(connections: RiderConnection[]): RiderConnection[] {
  return connections.filter((connection) => connection.state === "accepted");
}

export type OverviewActivity = Pick<RideHistorySummary, "id" | "startedAt" | "distanceKm" | "durationMinutes">;

export type OverviewRide = RideSummary & { createdAt: string; clubName: string | null };

export type OverviewClubUpdate = {
  id: string;
  clubId: string;
  clubName: string;
  createdAt: string;
} & (
  { kind: "post" | "photo"; text: string } |
  { kind: "ride"; text: string; startsAt: string }
);

export function isUpcomingOverviewRide(ride: RideSummary, now: number): boolean {
  return ride.type === "EVENT" && ride.status === "ACTIVE" && !ride.clubClosedAt
    && Date.parse(ride.startTime) > now && (!ride.expiresAt || Date.parse(ride.expiresAt) > now);
}

export function selectOverviewRides(rides: OverviewRide[], connections: RiderConnection[], userId: string, now: number) {
  const upcoming = rides.filter(ride => isUpcomingOverviewRide(ride, now))
    .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime) || a.id.localeCompare(b.id));
  const isMine = (ride: OverviewRide) => ride.hostId === userId || ride.joined;
  const next = upcoming.find(isMine) ?? null;
  const suggestions = upcoming.filter(ride => !isMine(ride)
    && (ride.clubId || ride.visibility === "public")
    && (ride.maxParticipants == null || ride.participantCount < ride.maxParticipants));
  const connected = new Map(selectAcceptedConnections(connections).map(({ counterpart }) => [counterpart.id, counterpart]));
  return {
    next,
    suggested: suggestions.slice(0, 3),
    connected: upcoming.filter(ride => ride.id !== next?.id && connected.has(ride.hostId)).slice(0, 3)
      .map(ride => ({ ...ride, hostName: connected.get(ride.hostId)?.displayName ?? null })),
    clubUpdates: upcoming.flatMap((ride): OverviewClubUpdate[] => ride.clubId && ride.clubName ? [{
      id: ride.id, clubId: ride.clubId, clubName: ride.clubName, kind: "ride", text: ride.title,
      createdAt: ride.createdAt, startsAt: ride.startTime
    }] : [])
  };
}

export function selectOverviewClubUpdates(updates: OverviewClubUpdate[]) {
  // Reserve a spot for each type so posts can't crowd out photos or rides.
  const sorted = updates.filter(item => Number.isFinite(Date.parse(item.createdAt)))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
      || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
  const firstOfEach = ["post", "photo", "ride"].flatMap(kind => {
    const first = sorted.find(item => item.kind === kind);
    return first ? [first] : [];
  });
  const picks = new Set(firstOfEach);
  for (const item of sorted) {
    if (picks.size >= 5) break;
    picks.add(item);
  }
  return sorted.filter(item => picks.has(item));
}

export function buildOverviewActivity(rides: OverviewActivity[], now: Date, timeZone: string) {
  const weeks = Array.from({ length: 4 }, (_, index) => ({
    ...getStatusWeek(now, timeZone, index), distanceKm: 0, durationMinutes: 0, rideCount: 0
  }));
  const weeksById = new Map(weeks.map(week => [week.id, week]));
  const distances: (OverviewActivity & { distanceKm: number })[] = [];
  for (const ride of rides) {
    const start = new Date(ride.startedAt);
    if (!Number.isFinite(start.getTime()) || start > now) continue;
    const week = weeksById.get(getStatusWeek(start, timeZone).id);
    if (!week) continue;
    week.rideCount += 1;
    if (ride.distanceKm != null && Number.isFinite(ride.distanceKm) && ride.distanceKm > 0) {
      week.distanceKm += ride.distanceKm;
      distances.push({ ...ride, distanceKm: ride.distanceKm });
    }
    if (ride.durationMinutes != null && Number.isFinite(ride.durationMinutes) && ride.durationMinutes > 0) {
      week.durationMinutes += ride.durationMinutes;
    }
  }
  const firstQuietWeek = weeks.findIndex(week => !week.rideCount);
  const streak = firstQuietWeek === -1 ? weeks.length : firstQuietWeek;
  const longest = distances.reduce<typeof distances[number] | null>((best, ride) =>
    !best || ride.distanceKm > best.distanceKm ? ride : best, null);
  return {
    weeks,
    streak,
    longest: longest && distances.some(ride => ride.distanceKm < longest.distanceKm) ? longest : null
  };
}
