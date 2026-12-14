import { Router, Request, Response, NextFunction } from "express";
import { EMAIL_PATTERN, requireObject, requireString } from "../lib/validation";
import * as credentialsAuthService from "../services/credentialsAuthService";
import * as demoService from "../services/demoService";
import {
  createDemoAccountLimiters,
  createFailedSignInLimiter,
  createRegistrationLimiter,
} from "../middleware/authRateLimit";

const router = Router();

// One counter per email shared by both password-checking routes, so guesses can't be split across them.
const failedSignInLimiter = createFailedSignInLimiter();

/**
 * Creates a new email/password account.
 * Body: { email: string; password: string }
 * Returns 201 { id, email }, 400 when the email is not an address, or 409 when it is already taken.
 */
router.post(
  "/register",
  createRegistrationLimiter(),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = requireObject(req.body);
      const email = requireString(body.email, "email", {
        max: 254,
        pattern: EMAIL_PATTERN,
        patternMessage: "Enter a valid email address",
      }).toLowerCase();
      const password = requireString(body.password, "password", { min: 8, max: 128 });
      const user = await credentialsAuthService.registerUser(email, password);
      res.status(201).json(user);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * Verifies an email and password, returning the user id on success.
 * Body: { email: string; password: string }
 * Returns 200 { id, email } or 401 when credentials are invalid.
 */
router.post(
  "/verify",
  failedSignInLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = requireObject(req.body);
      const email = requireString(body.email, "email", { max: 254 }).toLowerCase().trim();
      const password = requireString(body.password, "password", { max: 128 });
      const user = await credentialsAuthService.verifyCredentials(email, password);
      if (!user) {
        res.status(401).json({ error: "Invalid email or password" });
        return;
      }
      res.json(user);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * Verifies email and password, then issues a "remember me" token for one-click sign-in later.
 * Body: { email: string; password: string }
 * Returns 200 { id, email, token, expiresAt } or 401 when credentials are invalid.
 */
router.post(
  "/remember/issue",
  failedSignInLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = requireObject(req.body);
      const email = requireString(body.email, "email", { max: 254 }).toLowerCase().trim();
      const password = requireString(body.password, "password", { max: 128 });
      const issued = await credentialsAuthService.issueRememberToken(email, password);
      if (!issued) {
        res.status(401).json({ error: "Invalid email or password" });
        return;
      }
      res.json(issued);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * Exchanges a "remember me" token for the user it was issued to, without a password.
 * Body: { token: string }
 * Returns 200 { id, email } or 401 when the token is unknown or expired.
 */
router.post("/remember/verify", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = requireObject(req.body);
    const token = requireString(body.token, "token", { max: 256 });
    const user = await credentialsAuthService.verifyRememberToken(token);
    if (!user) {
      res.status(401).json({ error: "Saved sign-in has expired" });
      return;
    }
    res.json(user);
  } catch (err) {
    next(err);
  }
});

/**
 * Revokes a "remember me" token, e.g. when the user removes a saved account from the login screen.
 * Body: { token: string }
 */
router.delete("/remember", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = requireObject(req.body);
    const token = requireString(body.token, "token", { max: 256 });
    await credentialsAuthService.revokeRememberToken(token);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

/**
 * Provisions a throwaway demo account seeded with six months of transaction
 * history and returns a "remember me" token to sign the visitor straight in.
 * No body required.
 */
router.post(
  "/demo",
  ...createDemoAccountLimiters(),
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const { token, expiresAt } = await demoService.createDemoAccount();
      res.status(201).json({ token, expiresAt });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
