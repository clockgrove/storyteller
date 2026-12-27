/**
 * A media desk on a local port, with the routes and answers of Clockgrove's own. The picture is one the real desk
 * drew (desk-picture.svg). Its paintings and clips are a few bytes, since nothing here looks inside them.
 */

import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import type { Json } from "../extension/lib/world.ts";

export const PASS = "media.pass.sig";
export const PAINTING = "a painting";
export const PLACE = "ten seconds of the place";
export const TURN = "a turn with voices";

export interface FakeDesk {
  url: string;
  asked: { path: string; body: Json }[];
  /** Answers for a path, instead of the desk's usual one. */
  answers: Record<string, { status: number; body?: Json } | undefined>;
  /** Holds back paintings until it settles. */
  painting: Promise<void>;
  close(): void;
}

const base64 = (text: string) => Buffer.from(text).toString("base64");
const svg = readFileSync(new URL("./desk-picture.svg", import.meta.url), "utf8");

export async function fakeDesk(): Promise<FakeDesk> {
  const desk: Omit<FakeDesk, "url" | "close"> = { asked: [], answers: {}, painting: Promise.resolve() };
  const usual = (path: string, { answer }: Json): Json | null => {
    const place = ((answer as Json | undefined)?.look as Json | undefined)?.name;
    if (path === "/pictures") return { type: "image/svg+xml", svg, alt: `A drawing of the ${place}.`, view: {} };
    if (path === "/paintings") return { painted: true, madeBy: "ai", type: "image/jpeg", image: base64(PAINTING), alt: `Made by AI. A painting of the ${place}.` };
    if (path === "/sounds") return { type: "audio/mpeg", audio: base64(PLACE), transcript: [{ start: 0, end: 10, words: `Wind in the ${place}.` }] };
    if (path === "/radio") return { sent: true, madeBy: "ai", label: "Made by AI.", type: "audio/mpeg", audio: base64(TURN), transcript: [{ start: 0, end: 2, speaker: "Ann", words: "Mind the step." }], words: 3 };
    return null;
  };
  const server = createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += chunk;
    const path = request.url!;
    const send = (status: number, body: Json = {}) => void response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (request.headers.authorization !== `Bearer ${PASS}`) return send(401);
    const body = JSON.parse(text) as Json;
    desk.asked.push({ path, body });
    if (path === "/paintings") await desk.painting;
    const own = desk.answers[path];
    const answer = own ? own.body : usual(path, body);
    send(own?.status ?? (answer ? 200 : 404), answer ?? {});
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return Object.assign(desk, {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  });
}
