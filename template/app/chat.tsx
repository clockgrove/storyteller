"use client";

import { useEveAgent } from "eve/react";
import { type FormEvent, useEffect, useRef, useState } from "react";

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
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView();
  }, [agent.messages, agent.status]);
  // Files arrive after the words. Keep them in view, unless the player has scrolled up to read.
  const atEnd = useRef(true);
  const follow = () => {
    if (atEnd.current) end.current?.scrollIntoView();
  };

  // crypto.randomUUID is missing on a plain http address, such as a phone opening `next dev`.
  const [page] = useState(() => String(Math.random()));
  const say = (text: string) => void agent.send(text, { metadata: { page } }).catch(() => {});
  const tickets = new Map<string, string>();
  for (const message of agent.messages) {
    const turn = message.metadata?.turnId;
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
        onScroll={({ currentTarget: { scrollHeight, scrollTop, clientHeight } }) => {
          atEnd.current = scrollHeight - scrollTop - clientHeight < 40;
        }}
      >
        {agent.messages.length === 0 && agent.status === "idle" ? (
          <Welcome world={world} start={() => say("Let's play")} />
        ) : null}
        {agent.messages.flatMap((message, index) => {
          const words = paragraphs(message.parts).map((text, n) => (
            <p className={message.role} key={`${message.id}-${n}`}>
              {text}
            </p>
          ));
          const turn = message.metadata?.turnId;
          const ticket = turn && tickets.get(turn);
          if (turn && ticket && agent.session && message.role === "assistant" && message.metadata?.status === "complete") {
            const live = index === agent.messages.length - 1 && message.metadata.turnMetadata?.page === page;
            words.push(<Media key={turn} turn={turn} sessionId={agent.session.sessionId} ticket={ticket} live={live} onShown={follow} />);
          }
          return words;
        })}
        {agent.status === "busy" ? <p className="assistant waiting">…</p> : null}
        {problem ? (
          <p role="alert">
            {problem.text}{" "}
            {problem.over ? <button onClick={onNew} type="button">Start a new chat</button> : null}
          </p>
        ) : null}
        <div ref={end} />
      </div>
      <form onSubmit={submit}>
        <input aria-label="Message" autoComplete="off" disabled={agent.status === "resuming"} name="text" placeholder="Say what you want to do" />
        <button type="submit">Send</button>
      </form>
    </main>
  );
}
