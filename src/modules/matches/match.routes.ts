import { Router, type Request } from "express";
import { isValidObjectId } from "mongoose";
import { AccessToken } from "livekit-server-sdk";
import { Match } from "./match.model.js";
import { User } from "../users/user.model.js";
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

interface AuthRequestUser {
    id?: string;
    _id?: { toString(): string } | string;
    userId?: string;
    callSign?: string;
    accountTag?: "USER" | "FIGHTER" | "WATCHER";
}

/** Safely extracts a string ID from a raw string, ObjectId, or populated Mongoose document. */
function extractId(value: unknown): string | null {
    if (!value) return null;
    if (typeof value === "string") {
        const trimmed = value.trim();
        return trimmed.length > 0 ? trimmed : null;
    }
    if (typeof value === "object") {
        const obj = value as {
            _id?: unknown;
            id?: unknown;
            toString?: () => string;
        };
        if (obj._id !== undefined && obj._id !== value) {
            return extractId(obj._id);
        }
        if (typeof obj.toString === "function") {
            const str = obj.toString();
            if (str && str !== "[object Object]") return str;
        }
        if (typeof obj.id === "string" && obj.id.trim().length > 0) {
            return obj.id.trim();
        }
    }
    return null;
}

/**
- Public Live Fights Feed — accessible to ALL authenticated users (SPECTATOR, FIGHTER, WATCHER).
- STRICT PRIVACY STRIP: NEVER returns locationPin, realName, verifiedFaceUrl, or checklist.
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

/**
 * Generates a LiveKit room token for a match.
 * - Assigned WATCHER on an active (LOCKED/LIVE) match: canPublish = true
 * - Everyone else on a live broadcast: canPublish = false (view-only)
 */
router.post("/:matchId/stream-token", requireAuth, async (req, res) => {
    try {
        const livekitUrl = process.env.LIVEKIT_URL?.trim();
        const apiKey = process.env.LIVEKIT_API_KEY?.trim();
        const apiSecret = process.env.LIVEKIT_API_SECRET?.trim();

        if (!livekitUrl || !apiKey || !apiSecret) {
            res.status(500).json({ message: "LiveKit credentials are not configured" });
            return;
        }

        const rawMatchId = req.params.matchId;
        const matchId = Array.isArray(rawMatchId) ? rawMatchId[0] : rawMatchId;
        if (!matchId || !isValidObjectId(matchId)) {
            res.status(400).json({ message: "Invalid match ID" });
            return;
        }

        const authUser = (req as Request & { user?: AuthRequestUser }).user;
        const reqUserId =
            extractId(authUser?.userId) ??
            extractId(authUser?.id) ??
            extractId(authUser?._id);
        if (!reqUserId) {
            res.status(401).json({ message: "Unauthorized" });
            return;
        }

        const match = await Match.findById(matchId).select("status watcher stream");
        if (!match) {
            res.status(404).json({ message: "Match not found" });
            return;
        }

        const matchWatcherId = extractId(match.watcher);
        const status = match.status;
        const isLive = Boolean(match.stream?.isLive);
        const isAssignedWatcher = Boolean(
            matchWatcherId && reqUserId === matchWatcherId
        );
        const isBroadcaster = isAssignedWatcher && status === "LIVE";

        console.log("[stream-token]", {
            matchId: match.id,
            reqUserId,
            matchWatcherId,
            isBroadcaster,
            status,
            isLive,
        });

        // Allow assigned Watcher to pass only when the match is LIVE (never block with "stream is not live")
        if (isAssignedWatcher && status !== "LIVE") {
            res.status(400).json({ message: "Match is not active for streaming" });
            return;
        }

        // Viewers can only join once the Watcher has marked the match LIVE and streaming
        if (!isBroadcaster && !(status === "LIVE" && isLive)) {
            res.status(403).json({ message: "This match stream is not live" });
            return;
        }

        // Look up callSign if the JWT payload didn't include it
        let participantName = authUser?.callSign;
        if (!participantName) {
            const dbUser = await User.findById(reqUserId).select("callSign");
            participantName = dbUser?.callSign ?? "SPAR User";
        }

        const roomName = `match-${match.id}`;
        const at = new AccessToken(apiKey, apiSecret, {
            identity: reqUserId,
            name: participantName,
            ttl: "2h",
        });

        at.addGrant({
            roomJoin: true,
            room: roomName,
            canPublish: isBroadcaster,
            canPublishData: isBroadcaster,
            canSubscribe: true,
        });

        const token = await at.toJwt();

        res.json({
            token,
            wsUrl: livekitUrl,
            roomName,
            canPublish: isBroadcaster,
        });
    } catch (err) {
        console.error("Failed to generate LiveKit token:", err);
        res.status(500).json({ message: "Could not create stream token" });
    }
});

export default router;