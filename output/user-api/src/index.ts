import express from "express";
import type { Express } from "express";
import { userRouter } from "./routes";

export const app: Express = express();
const port = Number(process.env.PORT ?? 3000);

app.use(express.json());
app.use("/users", userRouter);

if (require.main === module) {
  app.listen(port, () => {
    console.log(`User API listening on port ${port}`);
  });
}
