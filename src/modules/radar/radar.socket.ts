import type { Server } from "socket.io";
import type { AuthedSocket } from "../../socket/socket.js";
import { User } from "../users/user.model.js";
import {
    upsertFighterOnRadar,
    removeFighterFromRadar,
    getPublicCityRadar,
} from "./radar.service.js";

export function registerRadarHandlers(io: Server, socket: AuthedSocket) {
    const { userId, city } = socket.data;

    socket.on("radar:ping", async (coords: { lat: number; lng: number }) => {
        if (typeof coords?.lat !== "number" || typeof coords?.lng !== "number") return;

        const user = await User.findById(userId);
        if (!user) return;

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
            exactCoords: coords,
        });

        // Broadcast updated fuzzed fighter list to everyone in the same city
        io.to(`city:${city}`).emit("radar:update", {
            city,
            onlineCount: getPublicCityRadar(city).length,
            fighters: getPublicCityRadar(city),
        });
    });

    socket.on("disconnect", () => {
        removeFighterFromRadar(city, userId);
        io.to(`city:${city}`).emit("radar:update", {
            city,
            onlineCount: getPublicCityRadar(city).length,
            fighters: getPublicCityRadar(city),
        });
    });
}