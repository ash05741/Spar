import { Router } from "express";
import type { Server } from "socket.io";
import { User } from "../users/user.model.js";
import { Match } from "../matches/match.model.js";
import { getOnlineFighterCount } from "../radar/radar.service.js";
import { getOnlineWatchers } from "../watchers/watcher.service.js";
import { requireAuth } from "../auth/auth.middleware.js";

const router = Router();

const TERMINAL_MATCH_STATUSES = ["ENDED", "COMPLETED", "CANCELLED", "DECLINED"];

/**
 * Computes live, non-drifting counts strictly from active DB records and currently online presence.
 * - `liveSpars`: active `LIVE` bouts with `stream.isLive === true` and an online assigned Watcher
 * - `watchersDispatched`: active non-terminal bouts (`LOCKED`, or `LIVE` with `stream.isLive === true`) with an online assigned Watcher
 * Excludes terminal statuses (`ENDED`, `COMPLETED`, `CANCELLED`, `DECLINED`) and stale un-streamed `LIVE` rows.
 */
export async function computeCityStatus(rawCity: string) {
    const city = String(rawCity || "global").toLowerCase().trim();
    const isGlobal = city === "global" || city === "all";
    const matchFilter = isGlobal ? {} : { city };
    const onlineWatcherIds = getOnlineWatchers(isGlobal ? undefined : city).map(
        (w) => w.userId
    );

    const watchingFilter: Record<string, unknown> = {
        ...matchFilter,
        watcher: { $in: onlineWatcherIds },
        $and: [
            { status: { $nin: TERMINAL_MATCH_STATUSES } },
            {
                $or: [
                    { status: "LOCKED" },
                    { status: "LIVE", "stream.isLive": true },
                ],
            },
        ],
    };

    const [liveSpars, watchersDispatched] =
        onlineWatcherIds.length === 0
            ? [0, 0]
            : await Promise.all([
                  Match.countDocuments({
                      ...matchFilter,
                      status: "LIVE",
                      "stream.isLive": true,
                      watcher: { $in: onlineWatcherIds },
                  }),
                  Match.countDocuments(watchingFilter),
              ]);

    const fightersOnline = isGlobal
        ? getOnlineFighterCount()
        : getOnlineFighterCount(city);

    return {
        city,
        fightersOnline,
        liveSpars,
        watchersDispatched,
    };
}

export async function emitCityStatus(io: Server, rawCity: string) {
    const city = String(rawCity || "global").toLowerCase().trim();
    const status = await computeCityStatus(city);
    io.to(`city:${city}`).emit("city:status", status);
    if (city !== "global") {
        const globalStatus = await computeCityStatus("global");
        io.to("city:global").emit("city:status", globalStatus);
    }
}

// 1. Top 50 FIGHTERS in a city (or globally if city === "global" / "all")
// Strictly excludes SPECTATOR and WATCHER accounts and never returns private fields.
router.get("/:city", requireAuth, async (req, res) => {
    const city = String(req.params.city).toLowerCase().trim();
    const filter: Record<string, string> =
        city === "global" || city === "all"
            ? { accountTag: "FIGHTER" }
            : { city, accountTag: "FIGHTER" };

    const fighters = await User.find(filter)
        .sort({ rank: -1, wins: -1 })
        .limit(50)
        .select(
            "callSign avatarUrl heightCm weightKg rank xp wins losses totalMatches watcherTier fightingStyle accountTag"
        );

    res.json({ city, leaderboard: fighters });
});

// 2. Live city status for the sidebar & Watcher HQ (always computed fresh)
router.get("/:city/status", requireAuth, async (req, res) => {
    const status = await computeCityStatus(String(req.params.city));
    res.json(status);
});

export default router;
