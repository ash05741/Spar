import type { Server } from "socket.io";
import type { AuthedSocket } from "../../socket/socket.js";
import { Match } from "./match.model.js";
import { User } from "../users/user.model.js";
import {
    getFighterExactCoords,
    removeFighterFromRadar,
} from "../radar/radar.service.js";
import {
    calculateMidpoint,
    cancelDispatch,
    startAutoDispatch,
} from "../watchers/watcher.service.js";
import { clearMatchDisconnectTimer } from "../watchers/watcher.socket.js";
import { emitCityStatus } from "../leaderboard/leaderboard.routes.js";

const DEFAULT_FALLBACK_COORDS = { lat: 40.688, lng: -73.968 };

async function isInFighterMode(userId: string): Promise<boolean> {
    const user = await User.findById(userId).select("accountTag activeMode");
    if (!user) return false;
    const mode = user.activeMode ?? user.accountTag;
    return (
        (user.accountTag === "FIGHTER" || user.accountTag === "WATCHER") &&
        mode === "FIGHTER"
    );
}

export function registerMatchHandlers(io: Server, socket: AuthedSocket) {
    const { userId, city } = socket.data;

    // 1. Fighter A challenges Fighter B
    socket.on("match:challenge", async ({ opponentId }: { opponentId: string }) => {
        if (!(await isInFighterMode(userId))) {
            socket.emit("match:error", {
                error: "Switch to Fighter mode to challenge fighters",
            });
            return;
        }
        if (!opponentId || opponentId === userId) return;

        // Prevent double-booking either fighter
        const activeMatch = await Match.findOne({
            status: { $in: ["CHALLENGED", "AGREED", "SEARCHING_WATCHER", "LOCKED", "LIVE"] },
            $or: [
                { fighterA: userId },
                { fighterB: userId },
                { fighterA: opponentId },
                { fighterB: opponentId },
            ],
        });

        if (activeMatch) {
            socket.emit("match:error", { error: "One of the fighters is already in an active match" });
            return;
        }

        const match = await Match.create({
            fighterA: userId,
            fighterB: opponentId,
            city,
            status: "CHALLENGED",
        });

        const challenger = await User.findById(userId);

        io.to(`user:${opponentId}`).emit("match:incoming", {
            matchId: match.id,
            challenger,
        });

        socket.emit("match:created", { matchId: match.id, status: match.status });
    });

    // 2. Fighter B accepts -> Unlock private face photos for both
    socket.on("match:accept", async ({ matchId }: { matchId: string }) => {
        if (!(await isInFighterMode(userId))) {
            socket.emit("match:error", {
                error: "Switch to Fighter mode to participate in matches",
            });
            return;
        }
        const match = await Match.findById(matchId);
        if (!match || match.status !== "CHALLENGED") return;
        if (match.fighterB.toString() !== userId) return;

        match.status = "AGREED";
        await match.save();

        // Explicitly select private identity fields ONLY now
        const [fighterA, fighterB] = await Promise.all([
            User.findById(match.fighterA).select("+realName +verifiedFaceUrl"),
            User.findById(match.fighterB).select("+realName +verifiedFaceUrl"),
        ]);

        if (!fighterA || !fighterB) return;

        io.to(`user:${fighterA.id}`).emit("match:revealed", {
            matchId: match.id,
            opponent: {
                callSign: fighterB.callSign,
                realName: fighterB.realName,
                verifiedFaceUrl: fighterB.verifiedFaceUrl,
                heightCm: fighterB.heightCm,
                weightKg: fighterB.weightKg,
            },
        });

        io.to(`user:${fighterB.id}`).emit("match:revealed", {
            matchId: match.id,
            opponent: {
                callSign: fighterA.callSign,
                realName: fighterA.realName,
                verifiedFaceUrl: fighterA.verifiedFaceUrl,
                heightCm: fighterA.heightCm,
                weightKg: fighterA.weightKg,
            },
        });
    });

    // 3. Both fighters confirm after seeing faces -> Proximity Auto-Dispatch Watcher
    socket.on("match:confirm", async ({ matchId }: { matchId: string }) => {
        if (!(await isInFighterMode(userId))) {
            socket.emit("match:error", {
                error: "Switch to Fighter mode to participate in matches",
            });
            return;
        }
        const match = await Match.findById(matchId);
        if (!match || match.status !== "AGREED") return;

        const fighterAId = match.fighterA.toString();
        const fighterBId = match.fighterB.toString();

        if (fighterAId === userId) match.fighterAConfirmed = true;
        else if (fighterBId === userId) match.fighterBConfirmed = true;
        else return;

        if (match.fighterAConfirmed && match.fighterBConfirmed) {
            match.status = "SEARCHING_WATCHER";

            // Capture exact coordinates BEFORE removing fighters from public radar
            const coordsA = getFighterExactCoords(fighterAId);
            const coordsB = getFighterExactCoords(fighterBId);
            const midpoint =
                coordsA && coordsB
                    ? calculateMidpoint(coordsA, coordsB)
                    : coordsA ?? coordsB ?? DEFAULT_FALLBACK_COORDS;

            // Remove both fighters from the public radar so nobody else can challenge them
            removeFighterFromRadar(fighterAId);
            removeFighterFromRadar(fighterBId);

            io.to(`user:${fighterAId}`).emit("match:searching_watcher", {
                matchId: match.id,
                midpoint,
            });
            io.to(`user:${fighterBId}`).emit("match:searching_watcher", {
                matchId: match.id,
                midpoint,
            });

            // Rapido-style proximity auto-dispatch: offer ONLY to closest online WATCHER
            startAutoDispatch(io, {
                matchId: match.id,
                city: match.city,
                targetCoords: midpoint,
                fighterIds: [fighterAId, fighterBId],
            });
        }

        await match.save();
    });

    // 4. One-Click Cancel (available at any stage before LIVE)
    socket.on("match:cancel", async ({ matchId }: { matchId: string }) => {
        if (!(await isInFighterMode(userId))) {
            socket.emit("match:error", {
                error: "Switch to Fighter mode to cancel matches",
            });
            return;
        }
        const match = await Match.findById(matchId);
        if (!match) return;

        const isParticipant =
            match.fighterA.toString() === userId || match.fighterB.toString() === userId;
        if (!isParticipant) return;

        if (["LIVE", "COMPLETED", "CANCELLED"].includes(match.status)) return;

        cancelDispatch(match.id, io);
        clearMatchDisconnectTimer(match.id);

        const wasStreaming = Boolean(match.stream?.isLive);
        match.status = "CANCELLED";
        match.stream = {
            ...match.stream,
            isLive: false,
        };
        match.cancelledBy = userId as any;
        await match.save();

        if (wasStreaming) {
            io.to(`city:${match.city}`)
                .to("stream:global")
                .to(`match:${match.id}`)
                .to(`user:${match.fighterA}`)
                .to(`user:${match.fighterB}`)
                .emit("match:stream_status", { matchId: match.id, isLive: false });
        }

        io.to(`user:${match.fighterA}`).emit("match:cancelled", { matchId: match.id });
        io.to(`user:${match.fighterB}`).emit("match:cancelled", { matchId: match.id });
        if (match.watcher) {
            io.to(`user:${match.watcher}`).emit("match:cancelled", { matchId: match.id });
        }
        await emitCityStatus(io, match.city);
    });
}
