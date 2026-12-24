import dotenv from "dotenv";
dotenv.config();

const DEFAULT_ORIGINS = [
    "https://spar-frontend-tawny.vercel.app",
    "http://localhost:5173",
];

function normalizeOrigin(origin: string): string {
    return origin.trim().replace(/\/+$/, "");
}

function buildAllowedOrigins(): string[] {
    const raw = [
        process.env.CLIENT_URL,
        process.env.FRONTEND_URL,
        process.env.CORS_ORIGIN,
    ]
        .filter(Boolean)
        .join(",");

    const configured = raw
        .split(",")
        .map(normalizeOrigin)
        .filter(Boolean);

    return Array.from(new Set([...DEFAULT_ORIGINS, ...configured]));
}

export const allowedOrigins = buildAllowedOrigins();

export function isOriginAllowed(origin: string | undefined): boolean {
    if (!origin) return true; // curl, Render health checks, server-to-server
    return allowedOrigins.includes(normalizeOrigin(origin));
}

export const env = {
    PORT: Number(process.env.PORT) || 5000,
    MONGO_URI: process.env.MONGO_URI || "",
    JWT_SECRET: process.env.JWT_SECRET || "dev_secret",
    allowedOrigins,
};
