import { z } from "zod";

export const signupSchema = z.object({
    email: z.string().email(),
    password: z.string().min(6),
    callSign: z.string().min(3).max(20),
    realName: z.string().min(2),
    heightCm: z.number().min(120).max(250),
    weightKg: z.number().min(35).max(200),
    fightingStyle: z.string().optional(),
    city: z.string().min(2),
});

export const loginSchema = z.object({
    email: z.string().email(),
    password: z.string().min(1),
});