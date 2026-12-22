import { fuzzCoordinates } from "../../core/privacy/fuzzer.js";
import { getDistanceKm } from "../../core/geo/distance.js";

export const DEFAULT_RADAR_RADIUS_KM = 10;

export interface ActiveFighter {
    userId: string;
    socketId?: string;
    callSign: string;
    avatarUrl: string;
    heightCm: number;
    weightKg: number;
    fightingStyle: string;
    rank: number;
    wins: number;
    losses: number;
    city: string;
    // Exact coords stay server-side; fuzzed coords go to the map
    exactCoords: { lat: number; lng: number };
    fuzzedCoords: { lat: number; lng: number };
}

export interface NearbyFighter extends Omit<ActiveFighter, "exactCoords" | "socketId"> {
    distanceKm: number;
}

// Single global GPS radar map: Map<userId, ActiveFighter>
const globalRadar = new Map<string, ActiveFighter>();

export function upsertFighterOnRadar(
    fighter: Omit<ActiveFighter, "fuzzedCoords">
) {
    const existing = globalRadar.get(fighter.userId);
    // Keep stable fuzz offset when stationary; re-fuzz if player moves > 350m
    const movedFar =
        !existing ||
        getDistanceKm(
            existing.exactCoords.lat,
            existing.exactCoords.lng,
            fighter.exactCoords.lat,
            fighter.exactCoords.lng
        ) > 0.35;

    const fuzzedCoords = movedFar
        ? fuzzCoordinates(fighter.exactCoords.lat, fighter.exactCoords.lng)
        : existing.fuzzedCoords;

    globalRadar.set(fighter.userId, {
        ...fighter,
        fuzzedCoords,
    });
}

export function removeFighterFromRadar(userId: string, socketId?: string) {
    if (!socketId) {
        globalRadar.delete(userId);
        return;
    }
    const existing = globalRadar.get(userId);
    // Avoid deleting a newer active tab/reconnected socket when an older socket closes
    if (existing && existing.socketId && existing.socketId !== socketId) {
        return;
    }
    globalRadar.delete(userId);
}

export function getFighterExactCoords(
    userId: string
): { lat: number; lng: number } | null {
    return globalRadar.get(userId)?.exactCoords ?? null;
}

/**
 * Returns all active fighters within `radiusKm` of `(lat, lng)`
 * with `exactCoords` stripped and `distanceKm` attached (sorted closest first).
 */
export function getNearbyFighters(
    lat: number,
    lng: number,
    radiusKm: number = DEFAULT_RADAR_RADIUS_KM
): NearbyFighter[] {
    const results: NearbyFighter[] = [];

    for (const fighter of globalRadar.values()) {
        const distanceKm = getDistanceKm(
            lat,
            lng,
            fighter.exactCoords.lat,
            fighter.exactCoords.lng
        );

        if (distanceKm <= radiusKm) {
            const { exactCoords: _, socketId: __, ...publicCard } = fighter;
            results.push({
                ...publicCard,
                distanceKm,
            });
        }
    }

    return results.sort((a, b) => a.distanceKm - b.distanceKm);
}

/**
 * Counts active fighters on the global radar (optionally filtered by city).
 */
export function getOnlineFighterCount(city?: string): number {
    if (!city) return globalRadar.size;
    const normalized = city.toLowerCase().trim();
    let count = 0;
    for (const fighter of globalRadar.values()) {
        if (fighter.city.toLowerCase().trim() === normalized) {
            count += 1;
        }
    }
    return count;
}
