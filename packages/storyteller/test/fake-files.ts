/** Guest runtime media routes with scripted file verdicts. */
import { createHash, randomUUID } from "node:crypto";

import type { Checked, FileKind } from "../extension/lib/world-files.ts";
import type { Json } from "../extension/lib/world.ts";
import type { Visitor } from "./fake-cave.ts";

export const SEEN_BY = "You, and the world's owner, who runs the world. Whoever finds it can open it.";
export const CHECKED_BY = { service: "Amazon Rekognition (AWS)", does: "looks for bank cards" };
export const BANK_CARD = "This photo shows a bank card, so it was deleted and nothing was kept.";
export const UNREACHABLE = "It couldn't be checked just now, so nothing was kept. Carry on playing, and try again later.";

type Verdict = Partial<Checked> & {
  /** The world takes the file, and its answer is lost on the way. */
  lost?: true;
  /** What the world says when it is asked again. */
  then?: Partial<Checked>;
};
interface Thing { id: string; item: string; kind: FileKind; holder: string | null; place: string }
type Answer = { status: number; body: Json; file?: never; type?: never } | { file: Buffer; type: string; status?: never; body?: never } | null;

export interface FakeFiles {
  /** The kinds the world takes. With none, it has the tools and takes nothing. */
  kinds: FileKind[];
  version: string;
  /** What the world finds, for each file in turn. One with none passes. */
  verdicts: Verdict[];
  /** Each file as the world got it. */
  received: { kind: FileKind; bytes: string }[];
  /** Each media route asked for, in order. */
  asked: string[];
  things(visitor: Visitor): Json[] | null;
  lying(visitor: Visitor): Json[];
  carried(visitor: Visitor): Json;
  actions(visitor: Visitor): Json[];
  act(visitor: Visitor, action: Json): Json | null;
  route(route: string, visitor: Visitor, query: URLSearchParams, body: Buffer): Answer;
}

export function fakeFiles(): FakeFiles {
  const agreed = new Map<string, string>();
  const uploads: (Checked & { by: string; then?: Partial<Checked> })[] = [];
  const kept = new Map<string, { bytes: Buffer; words: string }>();
  let things: Thing[] = [];
  /** Each visitor's last action, since a file opens only until the next one. */
  const last = new Map<string, Json>();
  const ownName = (kind: FileKind) => (kind === "photo" ? "photograph" : "tape");
  const shown = (thing: Thing) => ({ id: thing.id, name: ownName(thing.kind), description: `A ${ownName(thing.kind)} a visitor brought into the world.` });
  const near = (visitor: Visitor) => things.filter(({ holder, place }) => holder === visitor.token || (holder === null && place === visitor.place));
  const settle = (upload: Checked, bytes: Buffer, verdict: Partial<Checked>) => {
    Object.assign(upload, { state: "passed", ...verdict });
    if (upload.state !== "passed") return;
    upload.item = randomUUID();
    kept.set(upload.item, { bytes, words: `${upload.kind === "photo" ? "A picture of" : "A voice says"} ${bytes}.` });
  };
  const bare = ({ by: _by, then: _then, ...upload }: (typeof uploads)[number]): Json => ({ ...upload });
  const no = (status: number, error: string, reason?: string): Answer => ({ status, body: { error, ...(reason ? { reason } : {}) } });

  const files: FakeFiles = {
    kinds: ["photo", "sound"], version: "a".repeat(64), verdicts: [], received: [], asked: [],
    things: (visitor) => (near(visitor).length > 0 ? near(visitor).map((thing) => ({ ...shown(thing), carried: thing.holder !== null })) : null),
    lying: (visitor) => near(visitor).filter(({ holder }) => holder === null).map(shown),
    carried: (visitor) => {
      const mine = near(visitor).filter(({ holder }) => holder !== null).map(shown);
      return mine.length > 0 ? { inventory: mine } : {};
    },
    actions: (visitor) => near(visitor).flatMap(({ id, holder }) => [{ kind: "play", objectId: id }, { kind: holder ? "drop" : "pickup", objectId: id }]),
    act(visitor, action) {
      last.set(visitor.token, action);
      const thing = near(visitor).find(({ id }) => id === action.objectId);
      if (action.kind === "bring") {
        const upload = uploads.find(({ item, by }) => item === action.item && by === visitor.token);
        if (!upload || !kept.has(upload.item!)) return { refusal: "You have no photo or recording that passed the world with that id." };
        const id = `brought.${createHash("sha256").update(upload.item!).digest("hex").slice(0, 32)}`;
        if (things.some((other) => other.id === id)) return { refusal: "That is already in the world." };
        things.push({ id, item: upload.item!, kind: upload.kind, holder: visitor.token, place: visitor.place });
        return { answer: { thingId: id } };
      }
      if (!thing) return null;
      if (action.kind === "drop") return Object.assign(thing, { holder: null, place: visitor.place }), { answer: {} };
      if (action.kind === "pickup") return (thing.holder = visitor.token), { answer: {} };
      if (action.kind !== "play") return null;
      const media = { objectId: thing.id, medium: thing.kind === "photo" ? "photograph" : "recording", mediaId: thing.item, words: kept.get(thing.item)!.words };
      return { did: `${thing.kind === "photo" ? "showed" : "played"} the ${ownName(thing.kind)}`, seen: { medium: media.medium, words: media.words }, answer: { media: { ...media, by: visitor.token } } };
    },
    route(route, visitor, query, body) {
      files.asked.push(route);
      const mine = uploads.filter(({ by }) => by === visitor.token);
      const notice = { version: files.version, seenBy: SEEN_BY, checkedBy: files.kinds.length > 0 ? [CHECKED_BY] : [], deleting: "Erase anything you brought whenever you like." };
      if (route === "media/send") {
        const kind = query.get("kind") as FileKind;
        if (agreed.get(visitor.token) !== files.version) return no(403, "media_consent_needed", "Read what happens to what you bring, and say yes to it, before you send anything.");
        if (!files.kinds.includes(kind)) return no(403, "media_not_allowed", "This world doesn't take this kind of file.");
        const { lost, then, ...verdict } = files.verdicts.shift() ?? {};
        const upload: (typeof uploads)[number] = { uploadId: randomUUID(), kind, state: "checking", by: visitor.token, ...(then ? { then } : {}) };
        uploads.unshift(upload);
        if (verdict.outcome !== "unreachable") files.received.push({ kind, bytes: body.toString() });
        settle(upload, body, verdict);
        return lost ? null : { status: 200, body: { upload: bare(upload) } };
      }
      const given = JSON.parse(body.toString()) as Json;
      if (given.version !== 1) return no(400, "invalid-body");
      if (route === "media/status") return { status: 200, body: { notice, agreed: agreed.get(visitor.token) === files.version, uploads: mine.map(bare) } };
      if (route === "media/consent") {
        if (given.agree === false) return agreed.delete(visitor.token), { status: 200, body: { agreed: false } };
        if (given.agree !== files.version) return { status: 409, body: { error: "media_notice_changed", notice } };
        return agreed.set(visitor.token, files.version), { status: 200, body: { agreed: true } };
      }
      if (route === "media/collect") {
        const upload = mine.find(({ uploadId }) => uploadId === given.uploadId);
        if (!upload) return no(404, "media_upload_not_found");
        if (upload.then) settle(upload, Buffer.from(files.received.at(-1)!.bytes), upload.then);
        return { status: 200, body: { upload: bare(upload) } };
      }
      if (route === "media/erase") {
        const item = given.item ?? things.find(({ id }) => id === given.thing)?.item;
        if (!mine.some((upload) => upload.item === item) || !kept.delete(String(item))) return no(404, "media_item_not_found");
        things = things.filter((thing) => thing.item !== item);
        return { status: 200, body: { erased: true } };
      }
      if (route === "media/file") {
        const thing = near(visitor).find(({ id }) => id === given.event);
        const action = last.get(visitor.token);
        if (!thing) return no(404, "media_not_opened", "There is nothing to open here now.");
        if (action?.kind !== "play" || action.objectId !== thing.id || given.presents !== "both") {
          return no(403, "media_file_refused", "You viewed or played it too long ago to open its file now.");
        }
        return { file: kept.get(thing.item)!.bytes, type: thing.kind === "photo" ? "image/jpeg" : "audio/mp4" };
      }
      return no(404, "unknown-game");
    },
  };
  return files;
}
