import { Router } from "express";
import { User } from "./user.model.js";
import { requireAuth, type AuthRequest } from "../auth/auth.middleware.js";

const router = Router();

/**
 * Promote an eligible Fighter (watcherTier >= 1) to a dedicated WATCHER account.
 */
router.post("/promote-to-watcher", requireAuth, async (req: AuthRequest, res) => {
    const user = await User.findById(req.user!.userId);
    if (!user) {
        res.status(404).json({ error: "User not found" });
        return;
    }

    if (user.accountTag === "WATCHER") {
        res.json({
            message: "Account is already a Watcher",
            user,
        });
        return;
    }

    if (user.watcherTier < 1) {
        res.status(403).json({
            error: "You must unlock Watcher Tier 1+ (complete 5+ matches with conduct ≥ 80) before graduating to Watcher",
        });
        return;
    }

    user.accountTag = "WATCHER";
    await user.save();

    res.json({
        message: "Promoted to Watcher successfully",
        user,
    });
});

export default router;
