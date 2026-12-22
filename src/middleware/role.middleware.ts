import type { Response, NextFunction } from "express";
import type { AuthRequest } from "../modules/auth/auth.middleware.js";
import { User, type AccountTag } from "../modules/users/user.model.js";

export interface RoleAuthedRequest extends AuthRequest {
    accountTag?: AccountTag;
}

/**
 * Restricts an Express route strictly to permanent `accountTag === "WATCHER"` accounts.
 * Blocks both `USER` and `FIGHTER`. Must be placed after `requireAuth`.
 */
export async function requireWatcher(
    req: RoleAuthedRequest,
    res: Response,
    next: NextFunction
) {
    const userId = req.user?.userId;
    if (!userId) {
        res.status(401).json({ error: "Missing authentication" });
        return;
    }

    const user = await User.findById(userId).select("accountTag");
    if (!user) {
        res.status(404).json({ error: "User not found" });
        return;
    }

    if (user.accountTag !== "WATCHER") {
        res.status(403).json({ error: "Watcher access only" });
        return;
    }

    req.accountTag = "WATCHER";
    next();
}

/**
 * Restricts an Express route strictly to permanent `accountTag === "FIGHTER"` accounts.
 * Blocks both `USER` and `WATCHER`. Must be placed after `requireAuth`.
 */
export async function requireFighter(
    req: RoleAuthedRequest,
    res: Response,
    next: NextFunction
) {
    const userId = req.user?.userId;
    if (!userId) {
        res.status(401).json({ error: "Missing authentication" });
        return;
    }

    const user = await User.findById(userId).select("accountTag");
    if (!user) {
        res.status(404).json({ error: "User not found" });
        return;
    }

    if (user.accountTag !== "FIGHTER") {
        res.status(403).json({ error: "Fighter access only" });
        return;
    }

    req.accountTag = "FIGHTER";
    next();
}
