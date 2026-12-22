import passport from "passport";
import session from "express-session";
import connectPg from "connect-pg-simple";
import { storage } from "./storage";
import type { User } from "@shared/schema";

// 1. Setup Session Store
const PgStore = connectPg(session);
const sessionStore = new PgStore({
  conString: process.env.DATABASE_URL,
  createTableIfMissing: true, // This will use the 'sessions' table we already have
  tableName: "sessions",
});

// 2. Configure Session Middleware
export const sessionMiddleware = session({
  store: sessionStore,
  secret: process.env.SESSION_SECRET!,
  resave: false,
  saveUninitialized: false,
  cookie: {
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    // The page and the API share one origin, so the cookie never needs to
    // travel on cross-site requests. "lax" keeps it off cross-site form posts.
    sameSite: "lax",
  },
});

// 3. Password login was removed (see routes.ts). Sessions are created only
// by the GradPlacifyr SSO handler.

// 4. Serialize/Deserialize User for Sessions
// This tells Passport how to store the user in the session
passport.serializeUser((user: any, done) => {
  done(null, user.id);
});

passport.deserializeUser(async (id: string, done) => {
  try {
    const user = await storage.getUser(id);
    if (user) {
      const { hashedPassword, ...userWithoutPassword } = user;
      done(null, userWithoutPassword);
    } else {
      done(null, false);
    }
  } catch (err) {
    done(err);
  }
});

// 5. Create an `isAuthenticated` middleware
// This will protect our API routes
export const isAuthenticated = (req: any, res: any, next: any) => {
  if (req.isAuthenticated()) {
    return next();
  }
  res.status(401).json({ message: "Unauthorized" });
};

export default {};
