"use client";

import { useEveAgent } from "eve/react";
import { type FormEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { Help, helpIn } from "./help.tsx";
import { Media, ticketIn } from "./media.tsx";
import { paragraphs } from "./paragraphs.ts";
import { explain } from "./problem.ts";
import { welcome } from "./welcome.ts";

function useWorld() {
  const [world, setWorld] = useState(welcome);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/world", { signal: controller.signal })
      .then(async response => {
        if (!response.ok) return;
        const details: typeof welcome = await response.json();
        if (controller.signal.aborted) return;
        document.title = details.name;
        setWorld(details);
      })
      .catch(() => {}); // The owner's welcome and the start button already work.
    return () => controller.abort();
  }, []);

  return world;
}

function Welcome({ world, start }: { world: typeof welcome; start: () => void }) {
  return (
    <header>
      <h1>{world.name}</h1>
      <p>{world.purpose}</p>
      <button className="play" onClick={start} type="button">Start playing</button>
    </header>
  );
}

const SAVED = "storyteller-session";

/** Opens the conversation this browser had last time, if there is one. */
export function Chat() {
  const [sessionId, setSessionId] = useState<string | null>();
  useEffect(() => {
    setSessionId(localStorage.getItem(SAVED));
  }, []);
  if (sessionId === undefined) return null;
  return (
    <Conversation
      key={sessionId}
      onNew={() => {
        localStorage.removeItem(SAVED);
        location.reload();
      }}
      sessionId={sessionId}
    />
  );
}

function Conversation({ sessionId, onNew }: { sessionId: string | null; onNew: () => void }) {
  const world = useWorld();
  const agent = useEveAgent({
    initialSession: sessionId ? { sessionId, streamIndex: 0 } : undefined,
    resume: sessionId !== null,
    onSessionChange: (session) => {
      if (session) localStorage.setItem(SAVED, session.sessionId);
    },
  });
  const pane = useRef<HTMLDivElement>(null);
  const waiting = useRef<HTMLParagraphElement>(null);
  const latestPlayer = useRef<HTMLParagraphElement>(null);
  const following = useRef(true);
  const placed = useRef<{ player: HTMLElement; top: number } | null>(null);
  // A file from an earlier turn can land above the current one. Chromium may
  // already have compensated, so only correct the remaining displacement.
  const preserveTurn = useCallback(() => {
    const chat = pane.current;
    const anchor = placed.current;
    if (!chat || !following.current || !anchor || anchor.player !== latestPlayer.current) return;
    const paneTop = chat.getBoundingClientRect().top;
    const top = anchor.player.getBoundingClientRect().top - paneTop;
    if (top === anchor.top) return;
    chat.scrollTop += top - anchor.top;
    // The pane may have less overflow than the correction requires.
    anchor.top = anchor.player.getBoundingClientRect().top - paneTop;
  }, []);
  const placeTurn = useCallback(() => {
    const chat = pane.current;
    if (!chat || !following.current) return;
    const player = latestPlayer.current;
    const start = player?.nextElementSibling ?? player ?? chat.firstElementChild;
    if (!start) return;
    // Once words arrive, exclude the temporary indicator. Otherwise removing it clamps the
    // scroll position and the browser can restore that extra distance when a file arrives.
    const last = start === waiting.current ? start : waiting.current?.previousElementSibling ?? chat.lastElementChild;
    if (!last) return;
    const bounds = chat.getBoundingClientRect();
    const top = start.getBoundingClientRect().top - bounds.top;
    const bottom = last.getBoundingClientRect().bottom - bounds.bottom;
    chat.scrollTop += Math.min(top, bottom);
    placed.current = player ? { player, top: player.getBoundingClientRect().top - bounds.top } : null;
  }, []);
  useLayoutEffect(placeTurn, [placeTurn, agent.messages, agent.status]);

  // crypto.randomUUID is missing on a plain http address, such as a phone opening `next dev`.
  const [page] = useState(() => String(Math.random()));
  const say = (text: string) => {
    following.current = true;
    void agent.send(text, { metadata: { page } }).catch(() => {});
  };
  const playerIndex = agent.messages.findLastIndex(message => message.role === "user");
  const help = new Map<string, string>();
  const tickets = new Map<string, string>();
  for (const message of agent.messages) {
    const turn = message.metadata?.turnId;
    const referral = message.role === "assistant" && helpIn(message.parts);
    if (turn && referral && !help.has(turn)) help.set(turn, referral);
    const ticket = message.role === "assistant" && ticketIn(message.parts);
    if (turn && ticket) tickets.set(turn, ticket);
  }
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = String(new FormData(event.currentTarget).get("text") ?? "").trim();
    if (!text) return;
    event.currentTarget.reset();
    say(text);
  };
  const problem = agent.error ? explain(agent.error) : null;

  return (
    <main className="chat">
      <div
        aria-live="polite"
        className="messages"
        ref={pane}
        onScroll={({ currentTarget }) => {
          const anchor = placed.current;
          if (!anchor || !following.current) return;
          const top = anchor.player.getBoundingClientRect().top - currentTarget.getBoundingClientRect().top;
          if (Math.abs(top - anchor.top) >= 1) following.current = false;
        }}
      >
        {agent.messages.length === 0 && agent.status === "idle" ? (
          <Welcome world={world} start={() => say("Let's play")} />
        ) : null}
        {agent.messages.flatMap((message, index) => {
          const words = paragraphs(message.parts).map((text, n) => (
            <p className={message.role} key={`${message.id}-${n}`} ref={index === playerIndex ? latestPlayer : undefined}>
              {text}
            </p>
          ));
          const turn = message.metadata?.turnId;
          const ticket = turn && tickets.get(turn);
          if (turn && ticket && agent.session && message.role === "assistant" && message.metadata?.status === "complete") {
            const live = index === agent.messages.length - 1 && message.metadata.turnMetadata?.page === page;
            words.push(<Media key={turn} turn={turn} sessionId={agent.session.sessionId} ticket={ticket} live={live} onLayout={preserveTurn} />);
          }
          if (turn && message.role === "assistant" && help.has(turn) && agent.session) {
            const referral = help.get(turn)!;
            help.delete(turn);
            return [<Help onLayout={index > playerIndex ? placeTurn : preserveTurn} key={referral} ticket={referral} sessionId={agent.session.sessionId}>{words}</Help>];
          }
          return words;
        })}
        {agent.status === "busy" ? <p className="assistant waiting" ref={waiting}>…</p> : null}
        {problem ? (
          <p role="alert">
            {problem.text}{" "}
            {problem.over ? <button onClick={onNew} type="button">Start a new chat</button> : null}
          </p>
        ) : null}
      </div>
      <form onSubmit={submit}>
        <input aria-label="Message" autoComplete="off" disabled={agent.status === "resuming"} name="text" placeholder="Say what you want to do" />
        <button type="submit">Send</button>
      </form>
    </main>
  );
}
