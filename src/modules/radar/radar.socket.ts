import type { Server } from "socket.io";
import type { AuthedSocket } from "../../socket/socket.js";
import { User } from "../users/user.model.js";
import {
    DEFAULT_RADAR_RADIUS_KM,
    getFighterExactCoords,
    getNearbyFighters,
    removeFighterFromRadar,
    upsertFighterOnRadar,
} from "./radar.service.js";

/**
 * Emits personalized 10 km proximity radar updates directly to every
 * fighter within `DEFAULT_RADAR_RADIUS_KM` of `(originLat, originLng)`.
 */
function broadcastProximityRadar(
    io: Server,
    originLat: number,
    originLng: number,
    radiusKm: number = DEFAULT_RADAR_RADIUS_KM
) {
    const affectedFighters = getNearbyFighters(originLat, originLng, radiusKm);

    for (const target of affectedFighters) {
        const targetCoords = getFighterExactCoords(target.userId);
        if (!targetCoords) continue;

        const fightersForTarget = getNearbyFighters(
            targetCoords.lat,
            targetCoords.lng,
            radiusKm
        );

        io.to(`user:${target.userId}`).emit("radar:update", {
            onlineCount: fightersForTarget.length,
            fighters: fightersForTarget,
        });
    }
}

/**
 * Shared cleanup used by both `radar:leave` (switching to USER mode) and `disconnect`.
 */
function removeFighterAndBroadcast(io: Server, userId: string) {
    const lastCoords = getFighterExactCoords(userId);
    removeFighterFromRadar(userId);

    if (lastCoords) {
        broadcastProximityRadar(
            io,
            lastCoords.lat,
            lastCoords.lng,
            DEFAULT_RADAR_RADIUS_KM
        );
    }
}

export function registerRadarHandlers(io: Server, socket: AuthedSocket) {
    const { userId } = socket.data;

    socket.on("radar:ping", async (coords: { lat: number; lng: number }) => {
        // Strictly Fighter-only: USER and WATCHER accounts must NEVER enter the radar or receive fighter coords
        if (socket.data.accountTag !== "FIGHTER") return;

        if (typeof coords?.lat !== "number" || typeof coords?.lng !== "number") return;
        if (!Number.isFinite(coords.lat) || !Number.isFinite(coords.lng)) return;

        const user = await User.findById(userId);
        if (!user || user.accountTag !== "FIGHTER") return;

        const previousCoords = getFighterExactCoords(user.id);

        upsertFighterOnRadar({
            userId: user.id,
            callSign: user.callSign,
            avatarUrl: user.avatarUrl,
            heightCm: user.heightCm ?? 0,
            weightKg: user.weightKg ?? 0,
            fightingStyle: user.fightingStyle,
            rank: user.rank,
            wins: user.wins,
            losses: user.losses,
            city: user.city,
            exactCoords: { lat: coords.lat, lng: coords.lng },
        });

        broadcastProximityRadar(io, coords.lat, coords.lng, DEFAULT_RADAR_RADIUS_KM);

        if (previousCoords) {
            broadcastProximityRadar(
                io,
                previousCoords.lat,
                previousCoords.lng,
                DEFAULT_RADAR_RADIUS_KM
            );
        }
    });

    // Immediate removal when a Fighter switches activeMode to "USER"
    socket.on("radar:leave", () => {
        removeFighterAndBroadcast(io, userId);
    });

    socket.on("disconnect", () => {
        removeFighterAndBroadcast(io, userId);
    });
}
