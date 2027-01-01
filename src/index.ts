import { startBackupScheduler } from "./backup.js";
import { useMockSender } from "./bot.js";
import { startServer } from "./server.js";

startServer();
startBackupScheduler();
if (process.env.DISABLE_WHATSAPP === "1") {
  useMockSender("utama");
}
