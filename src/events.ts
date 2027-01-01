import type { ServerResponse } from "node:http";
import { currentAccountId } from "./accounts.js";

const clients = new Map<ServerResponse, string>();

export function addEventClient(response: ServerResponse, accountId: string): void {
  clients.set(response, accountId);
  response.on("close", () => {
    clients.delete(response);
  });
}

export function broadcast(event: string, data: unknown, scopeAccountId?: string | null): void {
  const targetAccount = scopeAccountId === undefined ? currentAccountId() : scopeAccountId;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const [client, clientAccount] of clients) {
    if (targetAccount === null || clientAccount === targetAccount) {
      client.write(payload);
    }
  }
}
