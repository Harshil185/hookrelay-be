import "dotenv/config";
import { buildApp } from "./app";
import { connectDB } from "./config/db";
import { startDeliveryWorker } from "./workers/delivery.worker";

const PORT = Number(process.env.PORT) || 4001;

async function startServer() {
  const app = await buildApp();
  try {
    await connectDB();
    app.log.info("Connected to MongoDB");

    const stopWorker = startDeliveryWorker(app.log);

    const shutdown = async () => {
      stopWorker();
      await app.close();
      process.exit(0);
    }
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);

    app.listen({ port: PORT, host: "0.0.0.0" });
  } catch (err) {
    app.log.error(err, "Failed to start HookRelay");
    process.exit(1);
  }
}

startServer();
