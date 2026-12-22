import { describe, expect, it } from "vitest";
import { type RecipientCandidate, recipientKey, resolveRecipients } from "./recipients.js";

const candidate = (token: string, actor: string, eligible = true): RecipientCandidate => ({ ref: { tokenUuid: token, actorUuid: actor, name: actor }, eligible });

const hayes = candidate("Scene.s.Token.hayes", "Actor.hayes");
const vale = candidate("Scene.s.Token.vale", "Actor.vale");
const own = candidate("", "Actor.own");

describe("who a chat control acts on", () => {
  it("follows the one order: the explicit binding, then controlled tokens, then the assigned Character, then nobody", () => {
    expect(resolveRecipients({ explicit: hayes, controlled: [vale], character: own })).toEqual({ route: "explicit", recipients: [hayes.ref], omitted: 0 });
    expect(resolveRecipients({ explicit: null, controlled: [vale, hayes], character: own })).toEqual({ route: "controlled", recipients: [vale.ref, hayes.ref], omitted: 0 });
    expect(resolveRecipients({ explicit: null, controlled: [], character: own })).toEqual({ route: "character", recipients: [own.ref], omitted: 0 });
    expect(resolveRecipients({ explicit: null, controlled: [], character: null })).toEqual({ route: "none", recipients: [], omitted: 0 });
  });

  it("never replaces an invalid explicit binding or an invalid selection with anyone else", () => {
    const gone = candidate("Scene.s.Token.gone", "Actor.gone", false);
    expect(resolveRecipients({ explicit: gone, controlled: [vale], character: own })).toEqual({ route: "explicit", recipients: [], omitted: 1 });
    expect(resolveRecipients({ explicit: null, controlled: [gone], character: own })).toEqual({ route: "controlled", recipients: [], omitted: 1 });
  });

  it("counts a linked Actor once and unlinked tokens apart, and accounts for the ineligible without naming them", () => {
    const linked = candidate("Scene.s.Token.hayes2", "Actor.hayes");
    const grunts = ["a", "b"].map((t) => candidate(`Scene.s.Token.${t}`, `Scene.s.Token.${t}.Actor.grunt`));
    const foreign = candidate("Scene.s.Token.secret", "Actor.secret", false);
    const resolved = resolveRecipients({ explicit: null, controlled: [hayes, linked, ...grunts, foreign], character: own });
    expect(resolved).toEqual({ route: "controlled", recipients: [hayes.ref, ...grunts.map((g) => g.ref)], omitted: 1 });
    expect(JSON.stringify(resolved)).not.toContain("secret");
  });

  it("identifies a recipient by its token, or its Actor without one", () => {
    expect([recipientKey(hayes.ref), recipientKey(own.ref)]).toEqual(["Scene.s.Token.hayes", "Actor.own"]);
  });
});
