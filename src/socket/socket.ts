import type { Server as HttpServer } from "http";
import { Server, type Socket } from "socket.io";
import jwt from "jsonwebtoken";
import { env, isOriginAllowed } from "../config/env.js";
import { User, type AccountTag } from "../modules/users/user.model.js";
import { registerRadarHandlers } from "../modules/radar/radar.socket.js";
import { registerMatchHandlers } from "../modules/matches/match.socket.js";
import { registerWatcherHandlers } from "../modules/watchers/watcher.socket.js";

export interface AuthedSocket extends Socket {
    data: {
        userId: string;
        city: string;
        accountTag: AccountTag;
    };
}

export function initSocket(httpServer: HttpServer) {
    const io = new Server(httpServer, {
        cors: {
            origin: (origin, callback) => {
                if (isOriginAllowed(origin)) {
                    callback(null, true);
                    return;
                }
                callback(null, false);
            },
            credentials: true,
            methods: ["GET", "POST"],
        },
    });

    // Verify JWT and attach authoritative role (accountTag) on every socket handshake
    io.use(async (socket, next) => {
        const token = socket.handshake.auth?.token as string | undefined;
        if (!token) {
            return next(new Error("Missing auth token"));
        }

        try {
            const payload = jwt.verify(token, env.JWT_SECRET) as {
                userId: string;
                city: string;
            };
            const user = await User.findById(payload.userId).select("accountTag city");
            if (!user) {
                return next(new Error("Account not found"));
            }

            socket.data.userId = user.id;
            socket.data.city = user.city || payload.city;
            socket.data.accountTag = user.accountTag;
            next();
        } catch {
            next(new Error("Invalid or expired token"));
        }
    });

    io.on("connection", (socket: AuthedSocket) => {
        const { userId, city, accountTag } = socket.data;

        // Join personal room, city room, and global public stream room (for Spectator live feed updates)
        socket.join(`user:${userId}`);
        socket.join(`city:${city}`);
        socket.join("stream:global");

        registerRadarHandlers(io, socket);
        registerMatchHandlers(io, socket);
        registerWatcherHandlers(io, socket);

        console.log(`Socket connected: ${userId} (${city}, ${accountTag})`);

        socket.on("disconnect", () => {
            console.log(`Socket disconnected: ${userId}`);
        });
    });

    return io;
}
