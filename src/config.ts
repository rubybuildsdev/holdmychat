import path from "node:path";
import { fileURLToPath } from "node:url";

try {
  process.loadEnvFile();
} catch {}

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const config = {
  rootDir,
  host: process.env.HOST ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 3210),
  dataDir: path.resolve(rootDir, process.env.DATA_DIR ?? "./data"),
  allowTestMessages: process.env.ALLOW_TEST_MESSAGES === "1",
  mockModel: process.env.MOCK_MODEL === "1",
  geminiApiKey: process.env.GEMINI_API_KEY ?? "",
  modelPrimary: process.env.GEMINI_MODEL_PRIMARY ?? "gemini-3.5-flash-lite",
  modelSecondary: process.env.GEMINI_MODEL_SECONDARY ?? "gemini-3.1-flash-lite",
  dashboardPin: process.env.DASHBOARD_PIN ?? ""
};
