import type { Server } from "socket.io";
import type { AuthedSocket } from "../../socket/socket.js";
import { User } from "../users/user.model.js";
import { Match } from "../matches/match.model.js";
import { MatchOutcome } from "../matches/match.model.js";
import { applyMatchResult } from "./progression.service.js";

export function registerWatcherHandlers(io: Server, socket: AuthedSocket) {
    const { userId, city } = socket.data;

    // 1. Toggle Watcher Mode ON/OFF
    socket.on("watcher:toggle", async ({ online }: { online: boolean }) => {
        const user = await User.findById(userId);
        if (!user || user.watcherTier < 1) {
            socket.emit("watcher:error", { error: "You have not unlocked Watcher status yet" });
            return;
        }

        if (online) {
            socket.join(`watchers:${city}`);
        } else {
            socket.leave(`watchers:${city}`);
        }

        socket.emit("watcher:status", { online, tier: user.watcherTier });
    });

    // 2. Watcher claims an available match (atomic lock)
    socket.on("watcher:accept", async ({ matchId }: { matchId: string }) => {
        const watcher = await User.findById(userId);
        if (!watcher || watcher.watcherTier < 1) return;

        const match = await Match.findOneAndUpdate(
            {
                _id: matchId,
                status: "SEARCHING_WATCHER",
                watcher: { $exists: false },
                fighterA: { $ne: userId }, // Cannot watch your own fight
                fighterB: { $ne: userId },
            },
            { $set: { watcher: userId } },
            { new: true }
        );

        if (!match) {
            socket.emit("watcher:error", { error: "Match already claimed or unavailable" });
            return;
        }

        // Notify both fighters that a Watcher is assigned and picking a spot
        const payload = { matchId: match.id, watcherCallSign: watcher.callSign };
        io.to(`user:${match.fighterA}`).emit("match:watcher_assigned", payload);
        io.to(`user:${match.fighterB}`).emit("match:watcher_assigned", payload);
        socket.emit("watcher:claimed", { matchId: match.id });
    });

    // 3. Watcher sets the neutral match location -> Match LOCKED
    socket.on(
        "watcher:set_location",
        async ({ matchId, lat, lng, label }: { matchId: string; lat: number; lng: number; label?: string }) => {
            const match = await Match.findOne({
                _id: matchId,
                watcher: userId,
                status: "SEARCHING_WATCHER",
            });

            if (!match) return;

            match.locationPin = { lat, lng, label };
            match.status = "LOCKED";
            await match.save();

            const payload = { matchId: match.id, locationPin: match.locationPin };
            io.to(`user:${match.fighterA}`).emit("match:locked", payload);
            io.to(`user:${match.fighterB}`).emit("match:locked", payload);
            socket.emit("match:locked", payload);
        }
    );

    // 4. Watcher completes 3-item checklist & starts the match -> LIVE
    socket.on(
        "watcher:start_match",
        async ({
            matchId,
            checklist,
        }: {
            matchId: string;
            checklist: { identityVerified: boolean; noWeapons: boolean; soloConfirmed: boolean };
        }) => {
            const allChecked =
                checklist?.identityVerified && checklist?.noWeapons && checklist?.soloConfirmed;

            if (!allChecked) {
                socket.emit("watcher:error", { error: "All 3 safety checks must be confirmed before starting" });
                return;
            }

            const match = await Match.findOne({
                _id: matchId,
                watcher: userId,
                status: "LOCKED",
            });

            if (!match) return;

            match.checklist = checklist;
            match.status = "LIVE";
            await match.save();

            io.to(`user:${match.fighterA}`).emit("match:live", { matchId: match.id });
            io.to(`user:${match.fighterB}`).emit("match:live", { matchId: match.id });
            socket.emit("match:live", { matchId: match.id });
        }
    );

    socket.on(
        "watcher:submit_result",
        async ({ matchId, outcome }: { matchId: string; outcome: MatchOutcome }) => {
            const validOutcomes: MatchOutcome[] = [
                "FIGHTER_A_WIN",
                "FIGHTER_B_WIN",
                "DRAW",
                "NO_CONTEST",
            ];
            if (!validOutcomes.includes(outcome)) return;

            const match = await Match.findOne({
                _id: matchId,
                watcher: userId,
                status: "LIVE",
            });

            if (!match) return;

            match.outcome = outcome;
            match.status = "COMPLETED";
            await match.save();

            await applyMatchResult(
                match.fighterA.toString(),
                match.fighterB.toString(),
                userId,
                outcome
            );

            const payload = { matchId: match.id, outcome };
            io.to(`user:${match.fighterA}`).emit("match:completed", payload);
            io.to(`user:${match.fighterB}`).emit("match:completed", payload);
            socket.emit("match:completed", payload);
        }
    );
}
