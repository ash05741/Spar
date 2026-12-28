import { Router } from "express";
import { z } from "zod";
import { User } from "./user.model.js";
import { requireAuth, type AuthRequest } from "../auth/auth.middleware.js";
import { requireFighter, requireWatcher } from "../../middleware/role.middleware.js";

const router = Router();

/** Easy-to-change constant for minimum rank required to apply as a Watcher */
export const MIN_WATCHER_RANK = 5;

const modeSchema = z.object({
    activeMode: z.enum(["USER", "FIGHTER", "WATCHER"]),
});

const watcherApplicationSchema = z.object({
    experience: z
        .string()
        .trim()
        .min(1, "Please describe your experience")
        .max(1000),
    reason: z
        .string()
        .trim()
        .min(1, "Please explain why you want to become a Watcher")
        .max(1000),
    agreedToRules: z
        .boolean()
        .refine((v) => v === true, "You must agree to the Fighter vs. Watcher neutrality & safety rules"),
});

const updateProfileSchema = z
    .object({
        heightCm: z
            .number({ message: "Height must be a valid number" })
            .finite("Height must be a finite number")
            .min(120, "Height must be between 120 cm and 250 cm")
            .max(250, "Height must be between 120 cm and 250 cm")
            .optional(),
        weightKg: z
            .number({ message: "Weight must be a valid number" })
            .finite("Weight must be a finite number")
            .min(35, "Weight must be between 35 kg and 200 kg")
            .max(200, "Weight must be between 35 kg and 200 kg")
            .optional(),
        fightingStyle: z
            .string()
            .trim()
            .min(2, "Fighting style must be at least 2 characters")
            .max(60, "Fighting style must be 60 characters or fewer")
            .optional(),
        city: z
            .string()
            .trim()
            .min(2, "City must be at least 2 characters")
            .max(80, "City must be 80 characters or fewer")
            .optional(),
    })
    .refine(
        (data) =>
            data.heightCm !== undefined ||
            data.weightKg !== undefined ||
            data.fightingStyle !== undefined ||
            data.city !== undefined,
        { message: "Provide at least one profile field to update" }
    );

function getWeightClass(weightKg?: number): string | null {
    if (typeof weightKg !== "number" || !Number.isFinite(weightKg)) return null;
    if (weightKg < 57) return "FLYWEIGHT";
    if (weightKg < 63) return "FEATHERWEIGHT";
    if (weightKg < 70) return "LIGHTWEIGHT";
    if (weightKg < 77) return "WELTERWEIGHT";
    if (weightKg < 86) return "MIDDLEWEIGHT";
    if (weightKg < 96) return "LIGHT HEAVYWEIGHT";
    return "HEAVYWEIGHT";
}

/**
 * Update the authenticated user's editable profile fields (heightCm, weightKg, fightingStyle, city).
 * Never exposes password, realName, or verifiedFaceUrl.
 */
router.patch("/me", requireAuth, async (req: AuthRequest, res) => {
    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten().fieldErrors });
        return;
    }

    const user = await User.findById(req.user!.userId);
    if (!user) {
        res.status(404).json({ error: "User not found" });
        return;
    }

    const { heightCm, weightKg, fightingStyle, city } = parsed.data;
    if (user.accountTag === "USER" && (heightCm !== undefined || weightKg !== undefined)) {
        res.status(403).json({
            error: "Watch-only USER accounts cannot set Fighter physical stats",
        });
        return;
    }

    if (heightCm !== undefined) user.heightCm = heightCm;
    if (weightKg !== undefined) user.weightKg = weightKg;
    if (fightingStyle !== undefined) user.fightingStyle = fightingStyle;
    if (city !== undefined) user.city = city.toLowerCase().trim();

    await user.save();

    res.json({
        message: "Profile updated",
        user,
        weightClass: getWeightClass(user.weightKg),
    });
});

/**
 * Toggle current active view mode (strictly server-enforced by permanent accountTag):
 *  - USER    -> only "USER"
 *  - FIGHTER -> "FIGHTER" | "USER"
 *  - WATCHER -> "WATCHER" | "FIGHTER" | "USER"
 */
router.patch("/mode", requireAuth, async (req: AuthRequest, res) => {
    const parsed = modeSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten().fieldErrors });
        return;
    }

    const { activeMode } = parsed.data;
    const user = await User.findById(req.user!.userId);
    if (!user) {
        res.status(404).json({ error: "User not found" });
        return;
    }

    const allowedModes: Record<string, Array<"USER" | "FIGHTER" | "WATCHER">> = {
        USER: ["USER"],
        FIGHTER: ["FIGHTER", "USER"],
        WATCHER: ["WATCHER", "FIGHTER", "USER"],
    };

    const allowed = allowedModes[user.accountTag] ?? ["USER"];
    if (!allowed.includes(activeMode)) {
        res.status(403).json({
            error: `Account tag ${user.accountTag} cannot switch to ${activeMode} mode`,
        });
        return;
    }

    user.activeMode = activeMode;
    await user.save();

    res.json({
        message: `Switched to ${activeMode} mode`,
        user,
    });
});

/**
 * Get the current user's Watcher application status and eligibility stats.
 */
router.get("/watcher-application", requireAuth, async (req: AuthRequest, res) => {
    const user = await User.findById(req.user!.userId).select(
        "accountTag activeMode rank watcherTier totalMatches conductScore watcherApplication"
    );
    if (!user) {
        res.status(404).json({ error: "User not found" });
        return;
    }

    res.json({
        accountTag: user.accountTag,
        activeMode: user.activeMode,
        rank: user.rank,
        minWatcherRank: MIN_WATCHER_RANK,
        watcherTier: user.watcherTier,
        totalMatches: user.totalMatches,
        conductScore: user.conductScore,
        watcherApplication: user.watcherApplication ?? {
            status: "NONE",
            experience: "",
            reason: "",
            agreedToRules: false,
        },
    });
});

/**
 * Rank-gated Watcher application (FIGHTER accounts only).
 * Permanently flips accountTag & activeMode to "WATCHER" on approval.
 */
router.post(
    "/apply-watcher",
    requireAuth,
    requireFighter,
    async (req: AuthRequest, res) => {
        const parsed = watcherApplicationSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: parsed.error.flatten().fieldErrors });
            return;
        }

        const user = await User.findById(req.user!.userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }

        if (user.rank < MIN_WATCHER_RANK) {
            res.status(403).json({
                error: `Rank too low to become a Watcher: current rank is ${user.rank}, minimum required rank is ${MIN_WATCHER_RANK}.`,
            });
            return;
        }

        user.watcherApplication = {
            status: "APPROVED",
            experience: parsed.data.experience,
            reason: parsed.data.reason,
            agreedToRules: true,
            submittedAt: new Date(),
        };
        user.accountTag = "WATCHER";
        user.activeMode = "WATCHER";
        await user.save();

        res.status(201).json({
            message: "Application approved! Welcome to Watcher HQ.",
            watcherApplication: user.watcherApplication,
            user,
        });
    }
);

/**
 * Strict Watcher-only settings endpoint (returns 403 "Watcher access only" for USER/FIGHTER).
 */
router.get(
    "/watcher-settings",
    requireAuth,
    requireWatcher,
    async (req: AuthRequest, res) => {
        const user = await User.findById(req.user!.userId).select(
            "callSign city watcherTier accountTag activeMode conductScore xp"
        );
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }

        res.json({
            role: "WATCHER",
            canStream: true,
            canDispatch: true,
            dispatchRadiusPolicy: "CLOSEST_MIDPOINT_HAVERSINE",
            offerTimeoutSeconds: 25,
            requiredChecklistItems: 4,
            watcher: user,
        });
    }
);

export default router;
