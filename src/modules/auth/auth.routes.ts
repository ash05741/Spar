import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { User } from "../users/user.model.js";
import { env } from "../../config/env.js";
import { signupSchema, loginSchema } from "./auth.validation.js";
import { requireAuth, type AuthRequest } from "./auth.middleware.js";

const router = Router();

function signToken(userId: string, city: string) {
    return jwt.sign({ userId, city }, env.JWT_SECRET, { expiresIn: "7d" });
}

router.post("/signup", async (req, res) => {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten().fieldErrors });
        return;
    }

    const { email, password, callSign, realName, heightCm, weightKg, fightingStyle, city } = parsed.data;

    const existing = await User.findOne({ $or: [{ email }, { callSign }] });
    if (existing) {
        res.status(409).json({ error: "Email or Call Sign already taken" });
        return;
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await User.create({
        email,
        password: hashedPassword,
        callSign,
        realName,
        heightCm,
        weightKg,
        fightingStyle,
        city,
    });

    const token = signToken(user.id, user.city);

    res.status(201).json({
        token,
        user: {
            id: user.id,
            callSign: user.callSign,
            city: user.city,
            rank: user.rank,
            watcherTier: user.watcherTier,
            accountTag: user.accountTag,
        },
    });
});

router.post("/login", async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten().fieldErrors });
        return;
    }

    const { email, password } = parsed.data;

    // Explicitly select password since it's hidden by default
    const user = await User.findOne({ email }).select("+password");
    if (!user || !(await bcrypt.compare(password, user.password))) {
        res.status(401).json({ error: "Invalid email or password" });
        return;
    }

    const token = signToken(user.id, user.city);

    res.json({
        token,
        user: {
            id: user.id,
            callSign: user.callSign,
            city: user.city,
            rank: user.rank,
            watcherTier: user.watcherTier,
            accountTag: user.accountTag,
        },
    });
});

router.get("/me", requireAuth, async (req: AuthRequest, res) => {
    const user = await User.findById(req.user!.userId);
    if (!user) {
        res.status(404).json({ error: "User not found" });
        return;
    }
    res.json({ user });
});

export default router;