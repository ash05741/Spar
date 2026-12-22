import { Schema, model, type Document } from "mongoose";

export type AccountTag = "USER" | "FIGHTER" | "WATCHER";
export type ActiveMode = "USER" | "FIGHTER" | "WATCHER";
export type WatcherApplicationStatus = "NONE" | "PENDING" | "APPROVED" | "REJECTED";

export interface IWatcherApplication {
    status: WatcherApplicationStatus;
    experience: string;
    reason: string;
    agreedToRules: boolean;
    submittedAt?: Date;
}

export interface IUser extends Document {
    email: string;
    password: string;

    // Public Card
    callSign: string;
    avatarUrl: string;
    heightCm?: number;
    weightKg?: number;
    fightingStyle: string;
    city: string;

    // Private Identity (required for FIGHTER/WATCHER; hidden by default)
    realName?: string;
    verifiedFaceUrl: string;

    // Progression & Role Status
    rank: number;
    xp: number;
    wins: number;
    losses: number;
    totalMatches: number;
    conductScore: number;
    watcherTier: 0 | 1 | 2 | 3;
    accountTag: AccountTag; // Permanent identity
    activeMode: ActiveMode; // Current UI/operational mode

    // Watcher Application record
    watcherApplication: IWatcherApplication;
}

const watcherApplicationSchema = new Schema<IWatcherApplication>(
    {
        status: {
            type: String,
            enum: ["NONE", "PENDING", "APPROVED", "REJECTED"],
            default: "NONE",
        },
        experience: { type: String, trim: true, default: "" },
        reason: { type: String, trim: true, default: "" },
        agreedToRules: { type: Boolean, default: false },
        submittedAt: { type: Date },
    },
    { _id: false }
);

function isCombatant(this: IUser): boolean {
    return this.accountTag !== "USER";
}

const userSchema = new Schema<IUser>(
    {
        email: { type: String, required: true, unique: true, lowercase: true, trim: true },
        password: { type: String, required: true, select: false },

        // Public Card
        callSign: { type: String, required: true, unique: true, trim: true },
        avatarUrl: { type: String, default: "" },
        heightCm: { type: Number, required: isCombatant },
        weightKg: { type: Number, required: isCombatant },
        fightingStyle: { type: String, default: "Freestyle" },
        city: { type: String, default: "global", lowercase: true, trim: true },

        // Private Identity (never returned publicly)
        realName: { type: String, required: isCombatant, select: false },
        verifiedFaceUrl: { type: String, default: "", select: false },

        // Progression & Role Status
        rank: { type: Number, default: 1000 },
        xp: { type: Number, default: 0 },
        wins: { type: Number, default: 0 },
        losses: { type: Number, default: 0 },
        totalMatches: { type: Number, default: 0 },
        conductScore: { type: Number, default: 100 },
        watcherTier: { type: Number, enum: [0, 1, 2, 3], default: 0 },
        accountTag: {
            type: String,
            enum: ["USER", "FIGHTER", "WATCHER"],
            default: "FIGHTER",
        },
        activeMode: {
            type: String,
            enum: ["USER", "FIGHTER", "WATCHER"],
            default: "FIGHTER",
        },
        watcherApplication: {
            type: watcherApplicationSchema,
            default: () => ({
                status: "NONE",
                experience: "",
                reason: "",
                agreedToRules: false,
            }),
        },
    },
    { timestamps: true }
);

export const User = model<IUser>("User", userSchema);
