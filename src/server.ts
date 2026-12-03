import "dotenv/config";
import { buildApp } from "./app";
import { connectDB } from "./config/db";

const PORT = Number(process.env.PORT) || 4001;

async function startServer() {
  const app = await buildApp();
  try {
    await connectDB();
    app.log.info("Connected to MongoDB");
    app.listen({ port: PORT, host: "0.0.0.0" });
  } catch (err) {
    app.log.error(err, "Failed to start HookRelay");
    process.exit(1);
  }
}

startServer();
