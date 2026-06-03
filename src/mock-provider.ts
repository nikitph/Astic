import type { FileManifest, LlmProvider, ProjectContext } from "./types.js";

export class MockProvider implements LlmProvider {
  public calls = 0;
  public tokensUsed = 0;

  public async plan(_userPurpose: string): Promise<FileManifest> {
    this.calls += 1;
    return {
      projectName: "user-api",
      files: [
        {
          path: "src/types.ts",
          purpose: "Shared type definitions for users, roles, JWT payloads, and API responses.",
          exports: ["UserRole", "User", "NewUser", "UpdateUser", "AuthPayload", "ApiResponse"],
          dependsOn: [],
        },
        {
          path: "src/store.ts",
          purpose: "In-memory user store with fully typed CRUD operations.",
          exports: ["UserStore", "createUserStore"],
          dependsOn: ["src/types.ts"],
        },
        {
          path: "src/auth.ts",
          purpose: "JWT authentication middleware and token generation helpers.",
          exports: ["AuthenticatedRequest", "authMiddleware", "generateToken"],
          dependsOn: ["src/types.ts"],
        },
        {
          path: "src/routes.ts",
          purpose: "Express router exposing authenticated user CRUD routes.",
          exports: ["userRouter"],
          dependsOn: ["src/types.ts", "src/store.ts", "src/auth.ts"],
        },
        {
          path: "src/index.ts",
          purpose: "Application entry point that creates and starts the Express server.",
          exports: ["app"],
          dependsOn: ["src/routes.ts"],
        },
      ],
      tsconfig: {
        strict: true,
        module: "commonjs",
        target: "ES2020",
        moduleResolution: "node",
        esModuleInterop: true,
        outDir: "dist",
        rootDir: "src",
        skipLibCheck: true,
      },
      dependencies: {
        express: "^4.21.2",
        jsonwebtoken: "^9.0.2",
      },
      devDependencies: {
        "@types/express": "^4.17.25",
        "@types/jsonwebtoken": "^9.0.10",
        "@types/node": "^20.19.25",
        typescript: "^5.9.3",
      },
    };
  }

  public async generate(context: ProjectContext): Promise<string> {
    this.calls += 1;
    const relativePath = context.fileSpec.path;
    const revising = Boolean(context.revisionDiagnostics?.length);

    if (relativePath === "src/routes.ts") {
      return revising ? fixedRoutesSource : brokenRoutesSource;
    }

    const source = sources[relativePath];
    if (!source) {
      throw new Error(`MockProvider has no source for ${relativePath}`);
    }
    return source;
  }
}

const sources: Record<string, string> = {
  "src/types.ts": `export type UserRole = "admin" | "member";

export interface User {
  id: number;
  email: string;
  role: UserRole;
}

export interface NewUser {
  email: string;
  role: UserRole;
}

export interface UpdateUser {
  email?: string;
  role?: UserRole;
}

export interface AuthPayload {
  userId: number;
  email: string;
  role: UserRole;
}

export interface ApiResponse<T> {
  data?: T;
  error?: string;
}
`,
  "src/store.ts": `import type { NewUser, UpdateUser, User } from "./types";

export interface UserStore {
  list(): User[];
  getById(id: number): User | undefined;
  create(input: NewUser): User;
  update(id: number, input: UpdateUser): User | undefined;
  delete(id: number): boolean;
}

export function createUserStore(seed: User[] = []): UserStore {
  let nextId = seed.reduce((max, user) => Math.max(max, user.id), 0) + 1;
  const users = new Map<number, User>(seed.map((user) => [user.id, user]));

  return {
    list(): User[] {
      return [...users.values()];
    },
    getById(id: number): User | undefined {
      return users.get(id);
    },
    create(input: NewUser): User {
      const user: User = { id: nextId, ...input };
      nextId += 1;
      users.set(user.id, user);
      return user;
    },
    update(id: number, input: UpdateUser): User | undefined {
      const current = users.get(id);
      if (!current) {
        return undefined;
      }
      const updated: User = { ...current, ...input };
      users.set(id, updated);
      return updated;
    },
    delete(id: number): boolean {
      return users.delete(id);
    },
  };
}
`,
  "src/auth.ts": `import type { NextFunction, Response, Request } from "express";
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
`,
  "src/index.ts": `import express from "express";
import type { Express } from "express";
import { userRouter } from "./routes";

export const app: Express = express();
const port = Number(process.env.PORT ?? 3000);

app.use(express.json());
app.use("/users", userRouter);

if (require.main === module) {
  app.listen(port, () => {
    console.log(\`User API listening on port \${port}\`);
  });
}
`,
};

const brokenRoutesSource = `import { Router } from "express";
import type { Router as ExpressRouter } from "express";
import { authMiddleware, generateToken } from "./auth";
import { createUserStore } from "./store";
import type { ApiResponse, AuthPayload, NewUser, UpdateUser, User } from "./types";

const store = createUserStore();

export const userRouter: ExpressRouter = Router();

userRouter.post("/token", (req, res) => {
  const payload: AuthPayload = req.body;
  res.json({ data: { token: generateToken(payload) } });
});

userRouter.use(authMiddleware);

userRouter.get("/", (_req, res) => {
  const response: ApiResponse<User[]> = { data: store.list() };
  res.json(response);
});

userRouter.get("/:id", (req, res) => {
  const user = store.getById(req.params.id);
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  res.json({ data: user });
});

userRouter.post("/", (req, res) => {
  const user = store.create(req.body as NewUser);
  res.status(201).json({ data: user });
});

userRouter.put("/:id", (req, res) => {
  const user = store.update(Number(req.params.id), req.body as UpdateUser);
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  res.json({ data: user });
});

userRouter.delete("/:id", (req, res) => {
  const deleted = store.delete(Number(req.params.id));
  res.status(deleted ? 204 : 404).send();
});
`;

const fixedRoutesSource = `import { Router } from "express";
import type { Router as ExpressRouter } from "express";
import { authMiddleware, generateToken } from "./auth";
import { createUserStore } from "./store";
import type { ApiResponse, AuthPayload, NewUser, UpdateUser, User } from "./types";

const store = createUserStore();

export const userRouter: ExpressRouter = Router();

userRouter.post("/token", (req, res) => {
  const payload = req.body as AuthPayload;
  res.json({ data: { token: generateToken(payload) } });
});

userRouter.use(authMiddleware);

userRouter.get("/", (_req, res) => {
  const response: ApiResponse<User[]> = { data: store.list() };
  res.json(response);
});

userRouter.get("/:id", (req, res) => {
  const user = store.getById(Number(req.params.id));
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  res.json({ data: user });
});

userRouter.post("/", (req, res) => {
  const user = store.create(req.body as NewUser);
  res.status(201).json({ data: user });
});

userRouter.put("/:id", (req, res) => {
  const user = store.update(Number(req.params.id), req.body as UpdateUser);
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  res.json({ data: user });
});

userRouter.delete("/:id", (req, res) => {
  const deleted = store.delete(Number(req.params.id));
  res.status(deleted ? 204 : 404).send();
});
`;
