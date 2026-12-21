import type { Server } from "socket.io";

export interface GeoCoords {
    lat: number;
    lng: number;
}

export interface OnlineWatcher {
    userId: string;
    callSign: string;
    city: string;
    watcherTier: 0 | 1 | 2 | 3;
    coords: GeoCoords;
    lastPingAt: number;
}

export const DISPATCH_TIMEOUT_SECONDS = 25;
const DISPATCH_TIMEOUT_MS = DISPATCH_TIMEOUT_SECONDS * 1000;

// Map<city, Map<userId, OnlineWatcher>>
const cityWatchers = new Map<string, Map<string, OnlineWatcher>>();

interface DispatchState {
    matchId: string;
    city: string;
    midpoint: GeoCoords;
    queue: Array<{ userId: string; callSign: string; distanceKm: number }>;
    currentIndex: number;
    currentWatcherId: string | null;
    timer: NodeJS.Timeout | null;
    fighterIds: [string, string];
}

// Map<matchId, DispatchState>
const activeDispatches = new Map<string, DispatchState>();

export function upsertOnlineWatcher(watcher: Omit<OnlineWatcher, "lastPingAt">) {
    const cityKey = watcher.city.toLowerCase().trim();
    if (!cityWatchers.has(cityKey)) {
        cityWatchers.set(cityKey, new Map());
    }

    cityWatchers.get(cityKey)!.set(watcher.userId, {
        ...watcher,
        city: cityKey,
        lastPingAt: Date.now(),
    });
}

export function removeOnlineWatcher(city: string, userId: string) {
    const cityKey = city.toLowerCase().trim();
    cityWatchers.get(cityKey)?.delete(userId);
}

export function getOnlineWatchers(city: string): OnlineWatcher[] {
    const cityKey = city.toLowerCase().trim();
    return Array.from(cityWatchers.get(cityKey)?.values() ?? []);
}

export function getWatcherCoords(city: string, userId: string): GeoCoords | null {
    const cityKey = city.toLowerCase().trim();
    return cityWatchers.get(cityKey)?.get(userId)?.coords ?? null;
}

export function calculateMidpoint(a: GeoCoords, b: GeoCoords): GeoCoords {
    return {
        lat: Number(((a.lat + b.lat) / 2).toFixed(5)),
        lng: Number(((a.lng + b.lng) / 2).toFixed(5)),
    };
}

/**
 * Great-circle Haversine distance in kilometers.
 */
export function haversineDistanceKm(a: GeoCoords, b: GeoCoords): number {
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const R = 6371;
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const sinLat = Math.sin(dLat / 2);
    const sinLng = Math.sin(dLng / 2);
    const h =
        sinLat * sinLat +
        Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
    const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
    return Number((R * c).toFixed(2));
}

export function getSortedWatchersByDistance(
    city: string,
    target: GeoCoords,
    excludeUserIds: string[] = []
): Array<{ watcher: OnlineWatcher; distanceKm: number }> {
    const excluded = new Set(excludeUserIds);
    return getOnlineWatchers(city)
        .filter((w) => !excluded.has(w.userId))
        .map((watcher) => ({
            watcher,
            distanceKm: haversineDistanceKm(watcher.coords, target),
        }))
        .sort((a, b) => a.distanceKm - b.distanceKm);
}

function clearDispatchTimer(state: DispatchState) {
    if (state.timer) {
        clearTimeout(state.timer);
        state.timer = null;
    }
}

function offerNextWatcher(io: Server, state: DispatchState) {
    clearDispatchTimer(state);

    // Ensure this dispatch is still active (not cancelled or claimed)
    if (activeDispatches.get(state.matchId) !== state) return;

    const candidate = state.queue[state.currentIndex];
    if (!candidate) {
        state.currentWatcherId = null;
        activeDispatches.delete(state.matchId);
        const [fighterA, fighterB] = state.fighterIds;
        const payload = {
            matchId: state.matchId,
            message: "No online Watchers available right now. Please try again shortly.",
        };
        io.to(`user:${fighterA}`).emit("match:watcher_unavailable", payload);
        io.to(`user:${fighterB}`).emit("match:watcher_unavailable", payload);
        return;
    }

    state.currentWatcherId = candidate.userId;
    const expiresAt = Date.now() + DISPATCH_TIMEOUT_MS;

    // Send private Rapido-style dispatch offer ONLY to the closest candidate
    io.to(`user:${candidate.userId}`).emit("watcher:dispatch_offer", {
        matchId: state.matchId,
        city: state.city,
        midpoint: state.midpoint,
        distanceKm: candidate.distanceKm,
        timeoutSeconds: DISPATCH_TIMEOUT_SECONDS,
        expiresAt,
        queuePosition: state.currentIndex + 1,
    });

    // Roll over automatically after 25s if unanswered
    state.timer = setTimeout(() => {
        if (activeDispatches.get(state.matchId) !== state) return;
        if (state.currentWatcherId !== candidate.userId) return;

        io.to(`user:${candidate.userId}`).emit("watcher:dispatch_expired", {
            matchId: state.matchId,
        });
        state.currentIndex += 1;
        offerNextWatcher(io, state);
    }, DISPATCH_TIMEOUT_MS);
}

/**
 * Starts proximity auto-dispatch for a confirmed match.
 */
export function startAutoDispatch(
    io: Server,
    params: {
        matchId: string;
        city: string;
        targetCoords: GeoCoords;
        fighterIds: [string, string];
    }
) {
    // Cancel any existing dispatch for the same match ID
    cancelDispatch(params.matchId);

    const sorted = getSortedWatchersByDistance(
        params.city,
        params.targetCoords,
        params.fighterIds
    );

    const state: DispatchState = {
        matchId: params.matchId,
        city: params.city,
        midpoint: params.targetCoords,
        queue: sorted.map(({ watcher, distanceKm }) => ({
            userId: watcher.userId,
            callSign: watcher.callSign,
            distanceKm,
        })),
        currentIndex: 0,
        currentWatcherId: null,
        timer: null,
        fighterIds: params.fighterIds,
    };

    activeDispatches.set(params.matchId, state);
    offerNextWatcher(io, state);
}

/**
 * Immediately advances auto-dispatch when the offered Watcher declines.
 */
export function handleWatcherDecline(io: Server, matchId: string, watcherId: string): boolean {
    const state = activeDispatches.get(matchId);
    if (!state || state.currentWatcherId !== watcherId) return false;

    clearDispatchTimer(state);
    state.currentIndex += 1;
    offerNextWatcher(io, state);
    return true;
}

/**
 * Stops auto-dispatch timer when a Watcher accepts the match.
 */
export function claimDispatch(matchId: string) {
    const state = activeDispatches.get(matchId);
    if (!state) return;
    clearDispatchTimer(state);
    activeDispatches.delete(matchId);
}

/**
 * Cancels auto-dispatch if the match is cancelled before assignment.
 */
export function cancelDispatch(matchId: string, io?: Server) {
    const state = activeDispatches.get(matchId);
    if (!state) return;
    clearDispatchTimer(state);
    if (io && state.currentWatcherId) {
        io.to(`user:${state.currentWatcherId}`).emit("watcher:dispatch_expired", {
            matchId,
        });
    }
    activeDispatches.delete(matchId);
}
