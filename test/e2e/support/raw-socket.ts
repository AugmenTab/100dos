import { type Page } from "@playwright/test";

type SocketInterface = { dispatch(event: string, request: object): Promise<{ result?: Record<string, unknown>[] }> };

/**
 * The raw document socket: what the server stores and returns, with no
 * client-side construction (and so no migration) in between. The server
 * runs no system code, so a document written this way is stored exactly as
 * given, as an older world holds it. The requesting client doesn't apply
 * its own request's response; a client that loads the world afterwards
 * constructs it the way Foundry always does (each model's migrateData).
 */
export async function raw(page: Page, request: object): Promise<Record<string, unknown>[]> {
  return page.evaluate(async (request) => {
    const socket = (foundry as unknown as { helpers: { SocketInterface: SocketInterface } }).helpers.SocketInterface;
    return (await socket.dispatch("modifyDocument", request)).result ?? [];
  }, request);
}
