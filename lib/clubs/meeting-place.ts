import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";

type Point = { x: number; y: number };
export type ClubMeetingPlace = { name: string; approximate: boolean };
type Coordinate = { latitude: number; longitude: number };

const coordinatePair = /^([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)$/;
const tileOrigin = "https://tiles.openfreemap.org";
const zoom = 14;
const tileCount = 2 ** zoom;
const searchLayers = [
  { layer: "poi", radiusMeters: 40 },
  { layer: "transportation_name", radiusMeters: 120 },
  { layer: "place", radiusMeters: 500 }
] as const;

export function savedMeetingPlace(value: string | null): string | null {
  const label = value?.trim();
  return label && !coordinatePair.test(label) ? label : null;
}

export function meetingCoordinates(value: string | null): Coordinate | null {
  const match = value?.trim().match(coordinatePair);
  if (!match) return null;
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;
}

function segmentDistance(point: Point, start: Point, end: Point) {
  const x = end.x - start.x;
  const y = end.y - start.y;
  const lengthSquared = x * x + y * y;
  const offset = lengthSquared ? ((point.x - start.x) * x + (point.y - start.y) * y) / lengthSquared : 0;
  const fraction = Math.min(1, Math.max(0, offset));
  return Math.hypot(point.x - start.x - fraction * x, point.y - start.y - fraction * y);
}

export async function findNearbyMeetingName({ latitude, longitude }: Coordinate): Promise<string | null> {
  if (Math.abs(latitude) > 85.05) return null;
  const latitudeRadians = latitude * Math.PI / 180;
  const tileX = (longitude + 180) / 360 * tileCount;
  const tileY = (1 - Math.asinh(Math.tan(latitudeRadians)) / Math.PI) / 2 * tileCount;
  const x = Math.min(Math.floor(tileX), tileCount - 1);
  const y = Math.floor(tileY);
  const tileWidthMeters = 40_075_017 * Math.cos(latitudeRadians) / tileCount;

  // Only request the public map tile. Match its labels to the pin locally.
  try {
    const options = { signal: AbortSignal.timeout(2500), next: { revalidate: 86_400 } };
    const source = await fetch(`${tileOrigin}/planet`, options);
    if (!source.ok) return null;
    const { tiles } = await source.json() as { tiles?: string[] };
    const template = tiles?.[0];
    if (!template?.startsWith(`${tileOrigin}/planet/`)) return null;
    const url = template.replace("{z}", String(zoom)).replace("{x}", String(x)).replace("{y}", String(y));
    const response = await fetch(url, options);
    if (!response.ok) return null;
    const tile = new VectorTile(new PbfReader(await response.arrayBuffer()));
    for (const { layer, radiusMeters } of searchLayers) {
      const features = tile.layers[layer];
      if (!features) continue;
      const point = { x: (tileX - x) * features.extent, y: (tileY - y) * features.extent };
      let closest = radiusMeters * features.extent / tileWidthMeters;
      let name: string | null = null;
      for (let i = 0; i < features.length; i++) {
        const feature = features.feature(i);
        const featureName = feature.properties.name;
        if (typeof featureName !== "string" || !featureName.trim()) continue;
        for (const line of feature.loadGeometry()) {
          for (let j = 0; j < line.length; j++) {
            const distance = segmentDistance(point, line[j], line[j + 1] ?? line[j]);
            if (distance < closest) {
              closest = distance;
              name = featureName.trim();
            }
          }
        }
      }
      if (name) return name;
    }
  } catch {
    return null;
  }
  return null;
}
