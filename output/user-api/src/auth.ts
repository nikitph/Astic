import type { NextFunction, Response, Request } from "express";
import jwt from "jsonwebtoken";
import type { AuthPayload } from "./types";

const jwtSecret = process.env.JWT_SECRET ?? "development-secret";

export interface AuthenticatedRequest extends Request {
  auth?: AuthPayload;
}

export function generateToken(payload: AuthPayload): string {
  return jwt.sign(payload, jwtSecret, { expiresIn: "1h" });
}

export function authMiddleware(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.header("authorization");
  const token = header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : undefined;

  if (!token) {
    res.status(401).json({ error: "Missing bearer token" });
    return;
  }

  try {
    req.auth = jwt.verify(token, jwtSecret) as AuthPayload;
    next();
  } catch {
    res.status(401).json({ error: "Invalid bearer token" });
  }
}
