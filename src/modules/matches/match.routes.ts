import { Router } from "express";
import { Match } from "./match.model.js";
import { requireAuth } from "../auth/auth.middleware.js";

const router = Router();

interface PopulatedPublicFighter {
    _id: { toString(): string };
    callSign: string;
    avatarUrl?: string;
    heightCm?: number;
    weightKg?: number;
    fightingStyle?: string;
    rank: number;
    wins: number;
    losses: number;
}

interface PopulatedWatcher {
    callSign: string;
}

/**
 * Public Live Fights Feed — accessible to ALL authenticated users (SPECTATOR, FIGHTER, WATCHER).
 * STRICT PRIVACY STRIP: NEVER returns locationPin, realName, verifiedFaceUrl, or checklist.
 */
router.get("/live", requireAuth, async (_req, res) => {
    const matches = await Match.find({
        status: "LIVE",
        "stream.isLive": true,
    })
        .sort({ "stream.startedAt": -1 })
        .populate(
            "fighterA",
            "callSign avatarUrl heightCm weightKg fightingStyle rank wins losses"
        )
        .populate(
            "fighterB",
            "callSign avatarUrl heightCm weightKg fightingStyle rank wins losses"
        )
        .populate("watcher", "callSign");

    const sanitized = matches
        .map((match) => {
            const fighterA = match.fighterA as unknown as PopulatedPublicFighter | null;
            const fighterB = match.fighterB as unknown as PopulatedPublicFighter | null;
            const watcher = match.watcher as unknown as PopulatedWatcher | null;
            if (!fighterA || !fighterB) return null;

            return {
                matchId: match.id,
                city: match.city,
                stream: {
                    isLive: Boolean(match.stream?.isLive),
                    startedAt: match.stream?.startedAt ?? null,
                    watcherCallSign: watcher?.callSign ?? "WATCHER",
                },
                fighterA: {
                    userId: fighterA._id.toString(),
                    callSign: fighterA.callSign,
                    avatarUrl: fighterA.avatarUrl ?? "",
                    heightCm: fighterA.heightCm ?? 0,
                    weightKg: fighterA.weightKg ?? 0,
                    fightingStyle: fighterA.fightingStyle ?? "Freestyle",
                    rank: fighterA.rank,
                    wins: fighterA.wins,
                    losses: fighterA.losses,
                },
                fighterB: {
                    userId: fighterB._id.toString(),
                    callSign: fighterB.callSign,
                    avatarUrl: fighterB.avatarUrl ?? "",
                    heightCm: fighterB.heightCm ?? 0,
                    weightKg: fighterB.weightKg ?? 0,
                    fightingStyle: fighterB.fightingStyle ?? "Freestyle",
                    rank: fighterB.rank,
                    wins: fighterB.wins,
                    losses: fighterB.losses,
                },
            };
        })
        .filter(Boolean);

    res.json({ matches: sanitized });
});

export default router;
