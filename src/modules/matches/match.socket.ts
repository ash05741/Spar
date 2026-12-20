import type { Server } from "socket.io";
import type { AuthedSocket } from "../../socket/socket.js";
import { Match } from "./match.model.js";
import { User } from "../users/user.model.js";
import { removeFighterFromRadar } from "../radar/radar.service.js";

export function registerMatchHandlers(io: Server, socket: AuthedSocket) {
    const { userId, city } = socket.data;

    // 1. Fighter A challenges Fighter B
    socket.on("match:challenge", async ({ opponentId }: { opponentId: string }) => {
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

    // 3. Both fighters confirm after seeing faces -> Search for Watcher
    socket.on("match:confirm", async ({ matchId }: { matchId: string }) => {
        const match = await Match.findById(matchId);
        if (!match || match.status !== "AGREED") return;

        if (match.fighterA.toString() === userId) match.fighterAConfirmed = true;
        else if (match.fighterB.toString() === userId) match.fighterBConfirmed = true;
        else return;

        if (match.fighterAConfirmed && match.fighterBConfirmed) {
            match.status = "SEARCHING_WATCHER";

            // Remove both fighters from the public radar so nobody else can challenge them
            removeFighterFromRadar(match.city, match.fighterA.toString());
            removeFighterFromRadar(match.city, match.fighterB.toString());

            io.to(`user:${match.fighterA}`).emit("match:searching_watcher", { matchId: match.id });
            io.to(`user:${match.fighterB}`).emit("match:searching_watcher", { matchId: match.id });

            // Broadcast to online Watchers in the city (handled in Milestone 8)
            io.to(`watchers:${match.city}`).emit("watcher:match_available", {
                matchId: match.id,
                city: match.city,
            });
        }

        await match.save();
    });

    // 4. One-Click Cancel (available at any stage before LIVE)
    socket.on("match:cancel", async ({ matchId }: { matchId: string }) => {
        const match = await Match.findById(matchId);
        if (!match) return;

        const isParticipant =
            match.fighterA.toString() === userId || match.fighterB.toString() === userId;
        if (!isParticipant) return;

        if (["LIVE", "COMPLETED", "CANCELLED"].includes(match.status)) return;

        match.status = "CANCELLED";
        match.cancelledBy = userId as any;
        await match.save();

        io.to(`user:${match.fighterA}`).emit("match:cancelled", { matchId: match.id });
        io.to(`user:${match.fighterB}`).emit("match:cancelled", { matchId: match.id });
    });
}