import { Schema, model, type Document } from "mongoose";

export type AccountTag = "FIGHTER" | "WATCHER";

export interface IUser extends Document {
    email: string;
    password: string;

    // Public Radar Card
    callSign: string;
    avatarUrl: string;
    heightCm: number;
    weightKg: number;
    fightingStyle: string;
    city: string;

    // Private Identity (unlocked only on mutual match agreement)
    realName: string;
    verifiedFaceUrl: string;

    // Progression & Watcher Status
    rank: number;
    xp: number;
    wins: number;
    losses: number;
    totalMatches: number;
    conductScore: number;
    watcherTier: 0 | 1 | 2 | 3; // 0 = Fighter only, 1-3 = Watcher tiers
    accountTag: AccountTag;
}

const userSchema = new Schema<IUser>(
    {
        email: { type: String, required: true, unique: true, lowercase: true, trim: true },
        password: { type: String, required: true, select: false },

        // Public Radar Card
        callSign: { type: String, required: true, unique: true, trim: true },
        avatarUrl: { type: String, default: "" },
        heightCm: { type: Number, required: true },
        weightKg: { type: Number, required: true },
        fightingStyle: { type: String, default: "Freestyle" },
        city: { type: String, required: true, lowercase: true, trim: true },

        // Private Identity
        realName: { type: String, required: true, select: false },
        verifiedFaceUrl: { type: String, default: "", select: false },

        // Progression & Watcher Status
        rank: { type: Number, default: 1000 },
        xp: { type: Number, default: 0 },
        wins: { type: Number, default: 0 },
        losses: { type: Number, default: 0 },
        totalMatches: { type: Number, default: 0 },
        conductScore: { type: Number, default: 100 },
        watcherTier: { type: Number, enum: [0, 1, 2, 3], default: 0 },
        accountTag: {
            type: String,
            enum: ["FIGHTER", "WATCHER"],
            default: "FIGHTER",
        },
    },
    { timestamps: true }
);

export const User = model<IUser>("User", userSchema);
