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

export function registerRadarHandlers(io: Server, socket: AuthedSocket) {
    const { userId } = socket.data;

    socket.on("radar:ping", async (coords: { lat: number; lng: number }) => {
        if (typeof coords?.lat !== "number" || typeof coords?.lng !== "number") return;
        if (!Number.isFinite(coords.lat) || !Number.isFinite(coords.lng)) return;

        const user = await User.findById(userId);
        if (!user) return;

        // Capture previous position so fighters who moved out of range also refresh
        const previousCoords = getFighterExactCoords(user.id);

        upsertFighterOnRadar({
            userId: user.id,
            callSign: user.callSign,
            avatarUrl: user.avatarUrl,
            heightCm: user.heightCm,
            weightKg: user.weightKg,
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

    socket.on("disconnect", () => {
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
    });
}
