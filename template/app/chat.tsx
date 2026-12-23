"use client";

import { useEveAgent } from "eve/react";
import { type FormEvent, useEffect, useRef, useState } from "react";

import { explain } from "./problem.ts";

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

  const say = (text: string) => void agent.send(text).catch(() => {});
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
      <div aria-live="polite" className="messages">
        {agent.messages.map((message) => {
          // Only words. Tool calls carry the world's ids, which players should not see.
          const text = message.parts.map((part) => (part.type === "text" ? part.text : "")).join("").trim();
          return text ? (
            <p className={message.role} key={message.id}>
              {text}
            </p>
          ) : null;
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
      {agent.messages.length === 0 && agent.status === "idle" ? (
        <button className="play" onClick={() => say("Let's play")} type="button">
          Start playing
        </button>
      ) : null}
      <form onSubmit={submit}>
        <input aria-label="Message" autoComplete="off" disabled={agent.status === "resuming"} name="text" placeholder="Say what you want to do" />
        <button type="submit">Send</button>
      </form>
    </main>
  );
}
