import { Router } from "express";
import { User } from "../users/user.model.js";
import { Match } from "../matches/match.model.js";
import { getPublicCityRadar } from "../radar/radar.service.js";
import { requireAuth } from "../auth/auth.middleware.js";

const router = Router();

// 1. Top 50 fighters in a city (sorted by rank, then wins)
router.get("/:city", requireAuth, async (req, res) => {
    const city = String(req.params.city).toLowerCase().trim();

    const fighters = await User.find({ city })
        .sort({ rank: -1, wins: -1 })
        .limit(50)
        .select("callSign avatarUrl rank xp wins losses totalMatches watcherTier fightingStyle");

    res.json({ city, leaderboard: fighters });
});

// 2. Live city status for the sidebar
router.get("/:city/status", requireAuth, async (req, res) => {
    const city = String(req.params.city).toLowerCase().trim();

    const [liveSpars, watchersDispatched] = await Promise.all([
        Match.countDocuments({ city, status: "LIVE" }),
        Match.countDocuments({ city, status: { $in: ["LOCKED", "LIVE"] } }),
    ]);

    const fightersOnline = getPublicCityRadar(city).length;

    res.json({
        city,
        fightersOnline,
        liveSpars,
        watchersDispatched,
    });
});

export default router;