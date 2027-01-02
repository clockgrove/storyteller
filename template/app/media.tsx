import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

interface Item {
  words: string;
  caption?: string;
  conditions?: string;
  type?: string;
  data?: string;
}

export function ticketIn(parts: readonly { type: string; output?: unknown }[]) {
  for (const part of parts.toReversed()) {
    const out = part.output;
    if (part.type === "tool" && out && typeof out === "object" && "media" in out && typeof out.media === "string") return out.media;
  }
}

async function receive(sessionId: string, ticket: string, show: (item: Item) => void) {
  const response = await fetch("/api/media", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId, ticket }),
  });
  if (!response.ok || !response.body) return;
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) return;
    const lines = (pending + value).split("\n");
    pending = lines.pop()!;
    for (const line of lines) show(JSON.parse(line));
  }
}

function File({ item, onLayout }: { item: Item; onLayout: () => void }) {
  const conditionId = useId();
  const [failed, setFailed] = useState(item.data === "");
  useLayoutEffect(onLayout, [onLayout, failed]);
  const { words, type, data } = item;
  const source = !failed && data && `data:${type};base64,${data}`;
  if (source && type?.startsWith("image/")) {
    return (
      <>
        <img alt={words} src={source} onLoad={onLayout} onError={() => setFailed(true)}
          aria-describedby={item.conditions ? conditionId : undefined} />
        {item.caption && <small>{item.caption}</small>}
        {item.conditions && <span hidden id={conditionId}>{item.conditions}</span>}
      </>
    );
  }
  if (type?.startsWith("audio/")) {
    return (
      <>
        {source && <audio controls preload="metadata" src={source} onError={() => setFailed(true)} />}
        {words && (
          <details open={failed}>
            <summary>Transcript</summary>
            <p>{words}</p>
          </details>
        )}
      </>
    );
  }
  return words ? <p className="assistant">{words}</p> : null;
}

interface Props {
  sessionId: string;
  turn: string;
  ticket: string;
  live: boolean;
  onLayout: () => void;
}

export function Media({ sessionId, turn, ticket, live, onLayout }: Props) {
  const key = `storyteller-words:${sessionId}:${turn}`;
  const [items, setItems] = useState<Item[]>(() => {
    try {
      // Older entries stored just strings. Never restore media bytes or playback state.
      const saved: (string | { words: string; type: string })[] = JSON.parse(localStorage.getItem(key) ?? "[]");
      return saved.map(item => typeof item === "string" ? { words: item } : { words: item.words, type: item.type });
    } catch {
      return [];
    }
  });
  const requested = useRef(false);
  useEffect(() => {
    // Turn routes describe the place NOW. Never redeem a replayed ticket.
    if (!live || requested.current) return;
    requested.current = true;
    const received: Item[] = [];
    void receive(sessionId, ticket, item => {
      received.push(item);
      setItems([...received]);
      try {
        const saved = received.map(file => file.type?.startsWith("audio/") ? { words: file.words, type: file.type } : file.words);
        localStorage.setItem(key, JSON.stringify(saved));
      } catch {
        // A full browser store needn't cost the player this turn's files.
      }
    }).catch(() => {});
  }, [live, key, sessionId, ticket]);
  return items.map((item, index) => <File item={item} key={index} onLayout={onLayout} />);
}
