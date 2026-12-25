import compression from "compression";
import express, { type Request, Response, NextFunction } from "express";
import { registerRoutes } from "./routes";
import { setupVite, serveStatic, log } from "./vite";
import passport from "passport";
import { sessionMiddleware } from "./auth";
import { isCrossSiteRequest, parseOriginList, SECURITY_HEADERS } from "./security";

const app = express();
app.set("trust proxy", 1); // Trust first proxy
app.disable("x-powered-by");
app.use(compression());
// Vite's development page needs inline scripts, which the policy forbids
if (process.env.NODE_ENV === "production") app.use((_req, res, next) => { res.set(SECURITY_HEADERS); next(); });

const allowedOrigins = parseOriginList(process.env.ALLOWED_ORIGINS);

// Refuse state-changing API calls that come from another site (CSRF).
// The app's own pages call the API from the same origin.
app.use("/api", (req, res, next) => {
  const host = req.get("x-forwarded-host") ?? req.get("host");
  const blocked = isCrossSiteRequest({
    method: req.method,
    secFetchSite: req.get("sec-fetch-site"),
    origin: req.get("origin"),
    selfOrigin: host ? `${req.protocol}://${host}` : undefined,
    allowedOrigins,
  });
  if (blocked) {
    return res.status(403).json({ message: "Cross-site request refused" });
  }
  next();
});

app.use(sessionMiddleware);
app.use(passport.initialize());
app.use(passport.session());

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}
app.use(
  express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  })
);
// No urlencoded parser: the API takes JSON only, so a plain HTML form on
// another site cannot fill in a request body.

app.use((req: any, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined = undefined;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    const userId = req.user?.id || "guest";
    if (path.startsWith("/api")) {
      let logLine = `${req.method} ${path} (${userId}) ${res.statusCode} in ${duration}ms`; // <-- Add user ID to log
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }

      if (logLine.length > 80) {
        logLine = logLine.slice(0, 79) + "…";
      }

      log(logLine);
    }
  });

  next();
});

(async () => {
  const server = await registerRoutes(app);
  app.use("/api", (_req, res) => { res.status(404).json({ message: "Not found" }); });

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    // An internal error can name tables or addresses, so it goes to the log and not to the student
    const message = status >= 500 ? "Something went wrong. Please try again." : err.message;

    // Throwing here would make Express cut the connection before the reply arrives
    if (status >= 500) console.error("Unhandled error:", err);
    res.status(status).json({ message });
  });

  if (app.get("env") === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const port = parseInt(process.env.PORT || "5000", 10);
  server.listen(
    {
      port,
      host: "0.0.0.0",
    },
    () => {
      log(`serving on port ${port}`);
    }
  );
})();
