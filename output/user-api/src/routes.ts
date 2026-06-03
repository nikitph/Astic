import { Router } from "express";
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
