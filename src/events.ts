import type { ServerResponse } from "node:http";

const clients = new Set<ServerResponse>();

export function addEventClient(response: ServerResponse): void {
  clients.add(response);
  response.on("close", () => {
    clients.delete(response);
  });
}

export function broadcast(event: string, data: unknown): void {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of clients) {
    client.write(payload);
  }
}
