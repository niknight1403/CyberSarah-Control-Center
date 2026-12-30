import type { NextFunction, Request, Response } from "express";

import { resolveAllowedOrigins } from "../../lib/allowed-origins-logic";
import { isTrpcRequestPath } from "../../lib/rate-limit-routing-logic";

const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_MAX_REQUESTS = 240;

type RateLimitEntry = { count: number; resetAt: number };

function configuredOrigins() {
  // Sprint 69: Capacitor-Origins (APK) sind immer erlaubt, damit die App
  // sich auch produktiv gegen die API authentifizieren kann ("Failed to fetch"-Fix).
  return resolveAllowedOrigins({
    configuredRaw: process.env.APP_ALLOWED_ORIGINS,
    isProduction: process.env.NODE_ENV === "production",
  });
}

export function createSecurityMiddleware() {
  const origins = configuredOrigins();
  const requests = new Map<string, RateLimitEntry>();
  const windowMs = Number(
    process.env.RATE_LIMIT_WINDOW_MS ?? DEFAULT_WINDOW_MS,
  );
  const maxRequests = Number(
    process.env.RATE_LIMIT_MAX_REQUESTS ?? DEFAULT_MAX_REQUESTS,
  );

  return (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (origin) {
      if (!origins.has(origin)) {
        res.status(403).json({ error: "Origin nicht zugelassen." });
        return;
      }
      res.header("Access-Control-Allow-Origin", origin);
      res.header("Vary", "Origin");
    }
    res.header(
      "Access-Control-Allow-Methods",
      "GET, POST, PUT, DELETE, OPTIONS",
    );
    res.header(
      "Access-Control-Allow-Headers",
      "Origin, X-Requested-With, Content-Type, Accept, Authorization, Stripe-Signature",
    );
    res.header("Access-Control-Allow-Credentials", "true");
    res.header("X-Content-Type-Options", "nosniff");
    res.header("X-Frame-Options", "DENY");
    res.header("Referrer-Policy", "no-referrer");

    if (req.method === "OPTIONS") {
      res.sendStatus(204);
      return;
    }

    const protectedTraffic =
      req.path?.startsWith("/api/") === true ||
      req.path?.startsWith("/oauth/") === true;
    // The public, lightweight health probe is used by Render and deployment
    // gates; it must not be starved by user/API traffic sharing the same IP.
    const healthProbe = req.method === "GET" && req.path === "/api/health";
    // Statische Web-/Expo-Assets, Fonts und Bilder duerfen das API-Budget nicht
    // verbrauchen. Sonst kann ein normaler App-Start den Nutzer selbst drosseln.
    if (!protectedTraffic || healthProbe) {
      next();
      return;
    }

    const now = Date.now();
    // Speicher-Hygiene: abgelaufene IP-Eintraege rauswerfen, damit die
    // Map nicht unendlich waechst (Memory-Leak-Guard, O(n) nur bei Bedarf).
    if (requests.size > 1_000) {
      for (const [staleKey, stale] of requests) {
        if (stale.resetAt <= now) requests.delete(staleKey);
      }
    }
    const key = req.ip || req.socket.remoteAddress || "unknown";
    const entry = requests.get(key);
    if (!entry || entry.resetAt <= now) {
      requests.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    entry.count += 1;
    if (entry.count > maxRequests) {
      const retryAfterSeconds = Math.ceil((entry.resetAt - now) / 1000);
      res.setHeader("Retry-After", retryAfterSeconds);
      // Sprint 159: tRPC-Anfragen NICHT hier mit rohem JSON ablehnen — das
      // sprengt die Batch-Envelope-Form, die der Client erwartet, und zeigt
      // "Unable to transform response from server". Statt dessen als Flag
      // durchreichen; server/_core/trpc.ts (rateLimitGuard) lehnt dort mit
      // einer korrekt geformten, verstaendlichen TRPCError ab.
      if (isTrpcRequestPath(req.path)) {
        res.locals.rateLimitExceeded = { retryAfterSeconds };
        next();
        return;
      }
      res
        .status(429)
        .json({ error: "Zu viele Anfragen. Bitte später erneut versuchen." });
      return;
    }
    next();
  };
}
