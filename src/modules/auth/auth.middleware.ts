import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { env } from "../../config/env.js";

export interface AuthRequest extends Request {
    user?: {
        userId: string;
        city: string;
    };
}

export function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
        res.status(401).json({ error: "Missing token" });
        return;
    }

    try {
        const token = header.split(" ")[1];
        const payload = jwt.verify(token, env.JWT_SECRET) as { userId: string; city: string };
        req.user = payload;
        next();
    } catch {
        res.status(401).json({ error: "Invalid or expired token" });
    }
}