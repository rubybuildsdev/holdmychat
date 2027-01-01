import { closeAllDbs } from "./accounts.js";
import { startBackupScheduler, stopBackupScheduler } from "./backup.js";
import { useMockSender } from "./bot.js";
import { startServer } from "./server.js";
import { disconnectAllAccounts } from "./whatsapp.js";

const server = startServer();
startBackupScheduler();
if (process.env.DISABLE_WHATSAPP === "1") {
  useMockSender("utama");
}

let shuttingDown = false;
function shutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  stopBackupScheduler();
  disconnectAllAccounts();
  server.close(() => {
    closeAllDbs();
    process.exit(0);
  });
  setTimeout(() => {
    closeAllDbs();
    process.exit(0);
  }, 3000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
