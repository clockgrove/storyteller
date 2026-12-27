/** Drive the dormant media pipeline directly from the cave fixture, without an MCP client. */
import { newFiles } from "../extension/lib/files.ts";
import { hide, newThread, refuse, type Slot } from "../extension/lib/game.ts";
import { restarted, saw } from "../extension/lib/showing.ts";
import type { MediaGame } from "../extension/lib/table.ts";
import { actionFor, readScene, showAnswer, showScene } from "../extension/lib/view.ts";
import { isJson, type Json } from "../extension/lib/world.ts";
import { actHere } from "../extension/lib/world-files.ts";

export function mediaFixture(run: (operation: string, args: Json) => Json): MediaGame {
  function own(slot: Slot, operation: string, args: Json = {}) {
    const { gameId, token } = slot.get().game!;
    return run(operation, { gameId, token, ...args });
  }

  function look(slot: Slot, how?: "checked" | "looked"): Json {
    const { game, files } = slot.get();
    const value = own(slot, "look");
    if (value.error) {
      slot.update(thread => ({ ...thread, over: true }));
      return refuse("game-gone", "The game is over.");
    }
    const { scene, known } = readScene(value, slot.get().known, game!.guestId, files?.ready);
    slot.update(thread => ({
      ...thread, scene, known, showing: how ? saw(thread.showing, value.answer, how) : thread.showing,
    }));
    return showScene(scene, known, true);
  }

  function seat(slot: Slot, value: Json) {
    const { token, gameId, answer } = value;
    if (typeof token !== "string" || typeof gameId !== "string" || !isJson(answer)) return value;
    const game = { gameId, token, guestId: String(answer.guestId), narrator: null };
    slot.update(({ showing, files }) => ({ ...newThread(), game, showing: restarted(showing), files: files && newFiles() }));
    return { opening: value.opening, ...look(slot, "looked") };
  }

  return {
    async startGame(_, slot, turn) {
      if (slot.get().game && slot.get().askedInTurn !== turn - 1) {
        slot.update(thread => ({ ...thread, askedInTurn: turn }));
        return { error: "confirm-first" };
      }
      return seat(slot, run("start_game", {}));
    },
    async joinGame(_, slot, turn, steered, invitation) {
      return seat(slot, run("join_game", { invitation }));
    },
    async invitation(_, slot) {
      return { invitation: String(own(slot, "invite").invitation), expiresAt: null };
    },
    async ask(_, slot) { return look(slot, "looked"); },
    async check(_, slot) { look(slot, "checked"); },
    async act(url, slot, wishes, signal, opens) {
      const game = slot.get().game!;
      const left = [...wishes];
      const steps: Json[] = [];
      let now = look(slot);
      while (left.length) {
        const wish = left.shift()!;
        const before = slot.get().scene!;
        const action = actionFor(before, wish.do);
        if (!action) {
          if (wish.do === "look around") now = look(slot, "looked");
          break;
        }
        const { leave, ...sent } = action;
        const reply = opens && sent.kind === "play"
          ? (await actHere({ mcp: url, gameId: game.gameId!, token: game.token }, sent, signal)).value!
          : own(slot, "act", { action: sent });
        const answer = isJson(reply.answer) ? reply.answer : reply;
        slot.update(thread => ({
          ...thread, showing: saw(thread.showing, answer, "acted"),
          files: thread.files && sent.kind === "bring" && !answer.refusal
            ? { ...thread.files, ready: thread.files.ready.filter(({ item }) => item !== sent.item), brought: [...thread.files.brought, String(sent.item)] }
            : thread.files,
        }));
        const media = answer.media;
        if (isJson(media) && typeof media.pass === "string" && (media.medium === "photograph" || media.medium === "recording")) {
          opens?.({ thing: String(sent.objectId), pass: media.pass, medium: media.medium, words: String(media.words) });
        }
        now = look(slot);
        steps.push({ did: wish.do, ...showAnswer(answer, action) });
        if (media || answer.refusal) break;
        const mine = Boolean(leave) && slot.get().scene!.things.find(thing => thing.carried && !before.things.some(t => t.id === thing.id));
        if (mine) left.unshift({ do: "drop " + mine.name });
      }
      return hide({ steps, now }, game, slot.get().known);
    },
  };
}
