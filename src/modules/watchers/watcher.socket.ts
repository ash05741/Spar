import type { Server } from "socket.io";
import type { AuthedSocket } from "../../socket/socket.js";
import { User } from "../users/user.model.js";
import { Match, type MatchOutcome } from "../matches/match.model.js";
import { emitCityStatus } from "../leaderboard/leaderboard.routes.js";
import { applyMatchResult } from "./progression.service.js";
import {
    claimDispatch,
    getWatcherCoords,
    handleWatcherDecline,
    removeOnlineWatcher,
    upsertOnlineWatcher,
} from "./watcher.service.js";

function toDossierFighter(user: {
    id: string;
    callSign: string;
    realName?: string;
    verifiedFaceUrl: string;
    avatarUrl: string;
    heightCm?: number;
    weightKg?: number;
    fightingStyle: string;
    rank: number;
    wins: number;
    losses: number;
}) {
    return {
        userId: user.id,
        callSign: user.callSign,
        realName: user.realName ?? user.callSign,
        verifiedFaceUrl: user.verifiedFaceUrl,
        avatarUrl: user.avatarUrl,
        heightCm: user.heightCm ?? 0,
        weightKg: user.weightKg ?? 0,
        fightingStyle: user.fightingStyle,
        rank: user.rank,
        wins: user.wins,
        losses: user.losses,
    };
}

const WATCHER_DISCONNECT_GRACE_MS = 75_000;

// In-memory grace timers keyed by matchId so quick refreshes/Wi-Fi drops don't kill a live bout
const watcherDisconnectTimers = new Map<string, NodeJS.Timeout>();

export function clearMatchDisconnectTimer(matchId: string) {
    const existing = watcherDisconnectTimers.get(matchId);
    if (existing) {
        clearTimeout(existing);
        watcherDisconnectTimers.delete(matchId);
    }
}

async function clearWatcherDisconnectTimers(watcherId: string) {
    if (watcherDisconnectTimers.size === 0) return;

    const activeMatches = await Match.find({
        watcher: watcherId,
        $or: [{ status: "LIVE" }, { "stream.isLive": true }],
    }).select("_id");

    for (const match of activeMatches) {
        clearMatchDisconnectTimer(match.id);
    }
}

function scheduleWatcherDisconnectCleanup(
    io: Server,
    watcherId: string,
    fallbackCity: string
) {
    void (async () => {
        const activeMatches = await Match.find({
            watcher: watcherId,
            $or: [{ status: "LIVE" }, { "stream.isLive": true }],
        }).select("_id city");

        if (activeMatches.length === 0) {
            await emitCityStatus(io, fallbackCity);
            return;
        }

        for (const active of activeMatches) {
            const matchId = active.id;
            clearMatchDisconnectTimer(matchId);

            const timer = setTimeout(() => {
                watcherDisconnectTimers.delete(matchId);
                void (async () => {
                    try {
                        const fresh = await Match.findById(matchId);
                        if (!fresh) return;
                        if (fresh.watcher?.toString() !== watcherId) return;

                        const stillLive =
                            fresh.status === "LIVE" || Boolean(fresh.stream?.isLive);
                        if (!stillLive) return;

                        fresh.stream = {
                            ...fresh.stream,
                            isLive: false,
                        };
                        fresh.status = "CANCELLED";
                        fresh.cancelledBy = watcherId as any;
                        await fresh.save();

                        io.to(`city:${fresh.city}`)
                            .to("stream:global")
                            .to(`match:${fresh.id}`)
                            .to(`user:${fresh.fighterA}`)
                            .to(`user:${fresh.fighterB}`)
                            .emit("match:stream_status", {
                                matchId: fresh.id,
                                isLive: false,
                            });

                        io.to(`user:${fresh.fighterA}`).emit("match:cancelled", {
                            matchId: fresh.id,
                        });
                        io.to(`user:${fresh.fighterB}`).emit("match:cancelled", {
                            matchId: fresh.id,
                        });
                        io.to(`user:${watcherId}`).emit("match:cancelled", {
                            matchId: fresh.id,
                        });

                        await emitCityStatus(io, fresh.city);
                    } catch (err) {
                        console.error(
                            `[watcher-disconnect-cleanup] Failed for match ${matchId}:`,
                            err
                        );
                    }
                })();
            }, WATCHER_DISCONNECT_GRACE_MS);

            watcherDisconnectTimers.set(matchId, timer);
        }

        await emitCityStatus(io, fallbackCity);
    })();
}

/**
 * Clears `stream.isLive` for any active streams owned by a Watcher explicitly going off-duty,
 * notifies viewers/fighters, and refreshes city status counts.
 */
async function stopWatcherActiveStreams(io: Server, watcherId: string, fallbackCity: string) {
    const activeStreams = await Match.find({
        watcher: watcherId,
        status: "LIVE",
        "stream.isLive": true,
    }).select("_id city fighterA fighterB");

    const affectedCities = new Set<string>([fallbackCity]);

    for (const match of activeStreams) {
        clearMatchDisconnectTimer(match.id);
        affectedCities.add(match.city);
        match.stream = {
            ...match.stream,
            isLive: false,
        };
        await match.save();

        io.to(`city:${match.city}`)
            .to("stream:global")
            .to(`match:${match.id}`)
            .to(`user:${match.fighterA}`)
            .to(`user:${match.fighterB}`)
            .emit("match:stream_status", { matchId: match.id, isLive: false });
    }

    for (const c of affectedCities) {
        await emitCityStatus(io, c);
    }
}

export function registerWatcherHandlers(io: Server, socket: AuthedSocket) {
    // Strictly lock ALL Watcher socket events/listeners to WATCHER accounts only
    if (socket.data.accountTag !== "WATCHER") return;

    const { userId, city } = socket.data;

    // Cancel any pending disconnect grace timers immediately on reconnect
    void clearWatcherDisconnectTimers(userId);

    // 1. Live Watcher GPS heartbeat & presence (`watcher:ping`)
    socket.on("watcher:ping", async (coords: { lat: number; lng: number }) => {
        if (typeof coords?.lat !== "number" || typeof coords?.lng !== "number") return;

        const user = await User.findById(userId);
        if (!user || user.accountTag !== "WATCHER") {
            socket.emit("watcher:error", {
                error: "Only WATCHER accounts can broadcast Watcher duty GPS",
            });
            return;
        }

        // Watchers fighting in FIGHTER mode or browsing in USER mode stay off-duty
        if ((user.activeMode ?? user.accountTag) !== "WATCHER") {
            socket.leave(`watchers:${user.city}`);
            removeOnlineWatcher(user.city, userId);
            socket.emit("watcher:status", { online: false, tier: user.watcherTier });
            return;
        }

        // Watcher is back online — cancel any pending disconnect cleanup timers
        await clearWatcherDisconnectTimers(userId);

        upsertOnlineWatcher({
            userId: user.id,
            callSign: user.callSign,
            city: user.city,
            watcherTier: user.watcherTier,
            coords: { lat: coords.lat, lng: coords.lng },
        });
        socket.join(`watchers:${user.city}`);

        socket.emit("watcher:status", {
            online: true,
            tier: user.watcherTier,
            coords: { lat: coords.lat, lng: coords.lng },
        });
        await emitCityStatus(io, user.city);

        // Stream live Watcher coordinates ONLY to fighters in matches assigned to this Watcher
        const assignedMatches = await Match.find({
            watcher: userId,
            status: { $in: ["SEARCHING_WATCHER", "LOCKED", "LIVE"] },
        }).select("_id fighterA fighterB");

        for (const match of assignedMatches) {
            const payload = {
                matchId: match.id,
                watcherCallSign: user.callSign,
                lat: coords.lat,
                lng: coords.lng,
                updatedAt: new Date().toISOString(),
            };
            io.to(`user:${match.fighterA}`).emit("watcher:location_update", payload);
            io.to(`user:${match.fighterB}`).emit("watcher:location_update", payload);
        }
    });

    // 2. Toggle Watcher Duty ON/OFF
    socket.on("watcher:toggle", async ({ online }: { online: boolean }) => {
        const user = await User.findById(userId);
        if (!user || user.accountTag !== "WATCHER") {
            socket.emit("watcher:error", {
                error: "Only WATCHER accounts can go on Watcher duty",
            });
            return;
        }

        if (online && (user.activeMode ?? user.accountTag) === "WATCHER") {
            socket.join(`watchers:${user.city}`);
        } else {
            socket.leave(`watchers:${user.city}`);
            removeOnlineWatcher(user.city, userId);
            await stopWatcherActiveStreams(io, userId, user.city);
        }

        socket.emit("watcher:status", { online, tier: user.watcherTier });
        await emitCityStatus(io, user.city);
    });

    // Explicit off-duty event when a Watcher switches activeMode to "USER"
    socket.on("watcher:leave", async () => {
        socket.leave(`watchers:${city}`);
        removeOnlineWatcher(city, userId);
        const user = await User.findById(userId).select("watcherTier city");
        if (user?.city) {
            socket.leave(`watchers:${user.city}`);
            removeOnlineWatcher(user.city, userId);
        }
        await stopWatcherActiveStreams(io, userId, user?.city ?? city);
        socket.emit("watcher:status", { online: false, tier: user?.watcherTier ?? 0 });
    });

    // 3. Decline a Rapido-style dispatch offer -> Immediate rollover to #2 closest Watcher
    socket.on("watcher:decline", ({ matchId }: { matchId: string }) => {
        if (!matchId) return;
        const rolledOver = handleWatcherDecline(io, matchId, userId);
        if (rolledOver) {
            socket.emit("watcher:dispatch_declined", { matchId });
        }
    });

    // 4. Accept an offered match -> Atomic lock + Send full Match Dossier
    socket.on("watcher:accept", async ({ matchId }: { matchId: string }) => {
        const watcher = await User.findById(userId);
        if (
            !watcher ||
            watcher.accountTag !== "WATCHER" ||
            (watcher.activeMode ?? watcher.accountTag) !== "WATCHER"
        ) {
            socket.emit("watcher:error", {
                error: "Switch to Watcher mode to accept match dispatches",
            });
            return;
        }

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

        // Stop auto-dispatch rollover timer immediately
        claimDispatch(match.id);
        socket.join(`match:${match.id}`);

        // Fetch BOTH fighters' full private dossiers for the assigned Watcher ONLY
        const [fighterA, fighterB] = await Promise.all([
            User.findById(match.fighterA).select("+realName +verifiedFaceUrl"),
            User.findById(match.fighterB).select("+realName +verifiedFaceUrl"),
        ]);

        const watcherCoords = getWatcherCoords(watcher.city, watcher.id);

        // Notify both fighters that a Watcher is assigned and heading over
        const fighterPayload = {
            matchId: match.id,
            watcherCallSign: watcher.callSign,
            watcherCoords,
        };
        io.to(`user:${match.fighterA}`).emit("match:watcher_assigned", fighterPayload);
        io.to(`user:${match.fighterB}`).emit("match:watcher_assigned", fighterPayload);

        // Send full Match Dossier to the assigned Watcher
        socket.emit("watcher:claimed", {
            matchId: match.id,
            city: match.city,
            status: match.status,
            dossier:
                fighterA && fighterB
                    ? {
                          fighterA: toDossierFighter(fighterA),
                          fighterB: toDossierFighter(fighterB),
                      }
                    : null,
        });
    });

    // 5. Watcher sets the neutral match location -> Match LOCKED
    socket.on(
        "watcher:set_location",
        async ({
            matchId,
            lat,
            lng,
            label,
        }: {
            matchId: string;
            lat: number;
            lng: number;
            label?: string;
        }) => {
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
            await emitCityStatus(io, match.city);
        }
    );

    // 6. Watcher completes ALL 4 genuine verification checks & starts the match -> LIVE
    socket.on(
        "watcher:start_match",
        async ({
            matchId,
            checklist,
        }: {
            matchId: string;
            checklist: {
                fightersGenuine: boolean;
                identityVerified: boolean;
                noWeapons: boolean;
                soloConfirmed: boolean;
            };
        }) => {
            const allChecked =
                Boolean(checklist?.fightersGenuine) &&
                Boolean(checklist?.identityVerified) &&
                Boolean(checklist?.noWeapons) &&
                Boolean(checklist?.soloConfirmed);

            if (!allChecked) {
                socket.emit("watcher:error", {
                    error: "All 4 safety & genuine-fighter checks must be confirmed before starting",
                });
                return;
            }

            const match = await Match.findOne({
                _id: matchId,
                watcher: userId,
                status: "LOCKED",
            });

            if (!match) return;

            match.checklist = {
                fightersGenuine: true,
                identityVerified: true,
                noWeapons: true,
                soloConfirmed: true,
            };
            match.status = "LIVE";
            await match.save();

            io.to(`user:${match.fighterA}`).emit("match:live", { matchId: match.id });
            io.to(`user:${match.fighterB}`).emit("match:live", { matchId: match.id });
            socket.emit("match:live", { matchId: match.id });
            await emitCityStatus(io, match.city);
        }
    );

    // 7. Watcher-ONLY live stream start
    socket.on("watcher:stream_start", async ({ matchId }: { matchId: string }) => {
        const match = await Match.findById(matchId);
        if (!match) {
            socket.emit("watcher:error", { error: "Match not found" });
            return;
        }
        if (match.watcher?.toString() !== userId) {
            socket.emit("watcher:error", {
                error: "Only the assigned Watcher can start the live stream",
            });
            return;
        }
        if (match.status !== "LIVE") {
            socket.emit("watcher:error", {
                error: "Live stream can only be started once the match is LIVE",
            });
            return;
        }

        const watcher = await User.findById(userId).select("callSign");
        const startedAt = new Date();
        match.stream = {
            isLive: true,
            startedAt,
            startedBy: userId as any,
        };
        await match.save();

        const payload = {
            matchId: match.id,
            isLive: true,
            startedAt: startedAt.toISOString(),
            watcherCallSign: watcher?.callSign ?? "WATCHER",
        };
        io.to(`city:${match.city}`)
            .to("stream:global")
            .to(`match:${match.id}`)
            .to(`user:${match.fighterA}`)
            .to(`user:${match.fighterB}`)
            .emit("match:stream_status", payload);
        await emitCityStatus(io, match.city);
    });

    // 8. Watcher-ONLY live stream stop
    socket.on("watcher:stream_stop", async ({ matchId }: { matchId: string }) => {
        const match = await Match.findById(matchId);
        if (!match) {
            socket.emit("watcher:error", { error: "Match not found" });
            return;
        }
        if (match.watcher?.toString() !== userId) {
            socket.emit("watcher:error", {
                error: "Only the assigned Watcher can stop the live stream",
            });
            return;
        }
        if (match.status !== "LIVE") {
            socket.emit("watcher:error", {
                error: "Live stream can only be stopped while the match is LIVE",
            });
            return;
        }

        const watcher = await User.findById(userId).select("callSign");
        clearMatchDisconnectTimer(match.id);
        match.stream = {
            ...match.stream,
            isLive: false,
        };
        await match.save();

        const payload = {
            matchId: match.id,
            isLive: false,
            watcherCallSign: watcher?.callSign ?? "WATCHER",
        };
        io.to(`city:${match.city}`)
            .to("stream:global")
            .to(`match:${match.id}`)
            .to(`user:${match.fighterA}`)
            .to(`user:${match.fighterB}`)
            .emit("match:stream_status", payload);
        await emitCityStatus(io, match.city);
    });

    // 9. Submit final match result & reward progression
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

            const wasStreaming = Boolean(match.stream?.isLive);
            clearMatchDisconnectTimer(match.id);
            match.outcome = outcome;
            match.status = "COMPLETED";
            match.stream = {
                ...match.stream,
                isLive: false,
            };
            await match.save();

            if (wasStreaming) {
                io.to(`city:${match.city}`)
                    .to("stream:global")
                    .to(`match:${match.id}`)
                    .to(`user:${match.fighterA}`)
                    .to(`user:${match.fighterB}`)
                    .emit("match:stream_status", { matchId: match.id, isLive: false });
            }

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
            await emitCityStatus(io, match.city);
        }
    );

    socket.on("disconnect", () => {
        removeOnlineWatcher(city, userId);
        // Grace period (75s) before auto-cancelling live matches & streams on disconnect
        scheduleWatcherDisconnectCleanup(io, userId, city);
    });
}
