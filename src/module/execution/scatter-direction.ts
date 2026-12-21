import { inventoryExecutor } from "../inventory/executor.js";

// ── Who rolls a Scatter's direction (19.6 review) ───────────────────────
//
// The direction die is the GM's. A GM's own use rolls it locally; a
// player's use asks the designated GM, through Foundry's User query
// channel, to roll it natively there and return the faces with the Roll
// (kept on the card beside the player's own dice). With no GM connected,
// or one that doesn't answer, nothing is rolled: each scattered landing
// waits in the review for the direction the GM gives at the table.

export const SCATTER_DIRECTION_QUERY = "dos100.scatterDirection";

const QUERY_TIMEOUT_MS = 15_000;
const MAX_DIRECTIONS = 400;

type DirectionRequest = { actorUuid: string; count: number };
type DirectionAnswer = { ok: true; faces: number[]; roll: object } | { ok: false; reason: string };

function isDirectionRequest(value: unknown): value is DirectionRequest {
  if (value === null || typeof value !== "object") return false;
  const { actorUuid, count } = value as Record<string, unknown>;
  return typeof actorUuid === "string" && Number.isInteger(count) && (count as number) >= 1 && (count as number) <= MAX_DIRECTIONS;
}

const validFaces = (faces: unknown, count: number): faces is number[] =>
  Array.isArray(faces) && faces.length === count && faces.every((f) => Number.isInteger(f) && f >= 1 && f <= 10);

async function rollDirections(count: number): Promise<{ faces: number[]; roll: Roll }> {
  const roll = await new Roll(`${count}d10`).evaluate();
  const faces = (roll.dice[0]?.results ?? []).map((r) => r.result);
  return { faces, roll };
}

// The GM's side: only for a requester who owns the acting Actor.
export async function handleScatterDirectionQuery(data: unknown, context: { user: User }): Promise<DirectionAnswer> {
  if (!game.user?.isGM) return { ok: false, reason: "notGm" };
  if (!isDirectionRequest(data)) return { ok: false, reason: "invalidRequest" };
  const actor = (await fromUuid(data.actorUuid)) as Actor | null;
  if (!actor) return { ok: false, reason: "notFound" };
  if (!actor.testUserPermission(context.user, "OWNER")) return { ok: false, reason: "permission" };
  const { faces, roll } = await rollDirections(data.count);
  return { ok: true, faces, roll: roll.toJSON() as object };
}

// `count` directions for this use, in order, with the Roll that made them;
// null when no GM can roll them now.
export async function scatterDirections(actor: Actor, count: number): Promise<{ faces: number[]; rolls: Roll[]; by: "gm" | "remote" } | null> {
  if (count === 0) return { faces: [], rolls: [], by: "gm" };
  if (game.user?.isGM) {
    const { faces, roll } = await rollDirections(count);
    return { faces, rolls: [roll], by: "gm" };
  }
  const gm = inventoryExecutor();
  if (!gm || !gm.isGM || !gm.active || gm.id === game.user?.id) return null;
  try {
    const answer = (await gm.query(SCATTER_DIRECTION_QUERY, { actorUuid: actor.uuid, count }, { timeout: QUERY_TIMEOUT_MS })) as DirectionAnswer;
    if (!answer?.ok || !validFaces(answer.faces, count)) return null;
    return { faces: answer.faces, rolls: [Roll.fromData(answer.roll)], by: "remote" };
  } catch (error) {
    console.warn("100DOS | No GM answered for a Scatter direction", error);
    return null;
  }
}
