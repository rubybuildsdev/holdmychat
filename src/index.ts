import { startBackupScheduler } from "./backup.js";
import { useMockSender } from "./bot.js";
import { startServer } from "./server.js";
import { connectWhatsApp } from "./whatsapp.js";

startServer();
startBackupScheduler();
if (process.env.DISABLE_WHATSAPP === "1") {
  useMockSender();
} else {
  void connectWhatsApp();
}
