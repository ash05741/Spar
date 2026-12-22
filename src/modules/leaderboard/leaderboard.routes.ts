import { Router } from "express";
import { User } from "../users/user.model.js";
import { Match } from "../matches/match.model.js";
import { getOnlineFighterCount } from "../radar/radar.service.js";
import { requireAuth } from "../auth/auth.middleware.js";

const router = Router();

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

// 2. Live city status for the sidebar
router.get("/:city/status", requireAuth, async (req, res) => {
    const city = String(req.params.city).toLowerCase().trim();
    const matchFilter =
        city === "global" || city === "all" ? {} : { city };

    const [liveSpars, watchersDispatched] = await Promise.all([
        Match.countDocuments({ ...matchFilter, status: "LIVE" }),
        Match.countDocuments({ ...matchFilter, status: { $in: ["LOCKED", "LIVE"] } }),
    ]);

    const fightersOnline =
        city === "global" || city === "all"
            ? getOnlineFighterCount()
            : getOnlineFighterCount(city);

    res.json({
        city,
        fightersOnline,
        liveSpars,
        watchersDispatched,
    });
});

export default router;
