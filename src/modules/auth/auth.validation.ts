import { z } from "zod";

const userSignupSchema = z.object({
    accountTag: z.literal("USER"),
    email: z.string().email(),
    password: z.string().min(6),
    callSign: z.string().min(3).max(20),
    city: z.string().trim().min(2).optional(),
});

const fighterSignupSchema = z.object({
    accountTag: z.literal("FIGHTER").optional().default("FIGHTER"),
    email: z.string().email(),
    password: z.string().min(6),
    callSign: z.string().min(3).max(20),
    realName: z.string().trim().min(2),
    heightCm: z.number().min(120).max(250),
    weightKg: z.number().min(35).max(200),
    fightingStyle: z.string().trim().optional(),
    city: z.string().trim().min(2),
});

export const signupSchema = z.union([userSignupSchema, fighterSignupSchema]);

export const loginSchema = z.object({
    email: z.string().email(),
    password: z.string().min(1),
});
