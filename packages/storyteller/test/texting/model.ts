// The model eve.test.ts plays with. It writes down all it is given, picks a tool by a script, and replies with
// everything the tool told it, the worst a model could do.
import { appendFileSync } from "node:fs";

import { mockModel } from "eve/evals";

function toolFor(text: string): { name: string; input: unknown } {
  const invitation = text.match(/Invitation: (\S+)/)?.[1];
  if (invitation) return { name: "world__join", input: { invitation, called: "Bo" } };
  if (text === "Let's play" || /i'm ada/i.test(text)) return { name: "world__start", input: { called: "Ada" } };
  if (/bring/i.test(text)) return { name: "world__invite", input: {} };
  if (/what happened/i.test(text)) return { name: "world__recap", input: {} };
  if (/pictures/i.test(text)) return { name: "world__pictures_and_sound", input: { pictures: /stop|no more/i.test(text) ? "off" : "on" } };
  if (/turn sound/i.test(text)) return { name: "world__pictures_and_sound", input: { sound: /off/i.test(text) ? "off" : "on" } };
  if (/how does it sound/i.test(text)) return { name: "world__pictures_and_sound", input: { play: true } };
  if (/^yes/i.test(text)) return { name: "world__photos_and_recordings", input: { agree: true } };
  if (text === "can I hear it again? listen") return { name: "world__act", input: { steps: [{ do: "listen" }], leftOut: [] } };
  if (/look/i.test(text)) return { name: "world__look", input: {} };
  if (text.startsWith("do ")) return { name: "world__act", input: { steps: text.split("\n")[0]!.slice(3).split(", ").map((wish) => ({ do: wish })), leftOut: [] } };
  return { name: "world__nothing_to_do", input: { because: "they are only chatting or asking how to play" } };
}

export const model = mockModel((request) => {
  appendFileSync(`${process.env.TRACES}/model.jsonl`, `${JSON.stringify(request)}\n`);
  if (request.messages.at(-1)!.role === "tool") {
    if (request.lastUserMessage === "I'm Ada, tell me a long story" || request.lastUserMessage === "Another long story") return "The lighthouse shines across the water.\n".repeat(50);
    if (request.lastUserMessage === "I'm Ada, tell me a short story" || request.lastUserMessage === "Tell me more") return "The tide turns.";
    return JSON.stringify(request.toolResults.at(-1)!.output);
  }
  return { toolCalls: [toolFor(request.lastUserMessage ?? "")] };
});
