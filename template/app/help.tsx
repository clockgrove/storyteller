import { type ReactNode, useEffect, useLayoutEffect, useState } from "react";

import { contacts } from "./contacts.ts";

export function helpIn(parts: readonly { type: string; output?: unknown }[]) {
  for (const { type, output } of parts) {
    if (type === "tool" && output && typeof output === "object" && "helpTicket" in output && typeof output.helpTicket === "string") {
      return output.helpTicket;
    }
  }
}

// Keep the original characters, including whitespace and punctuation around links.
function linked(words: string) {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const { start, end, href } of contacts(words)) {
    parts.push(words.slice(cursor, start), <a key={start} href={href} rel="noreferrer">{words.slice(start, end)}</a>);
    cursor = end;
  }
  return [...parts, words.slice(cursor)];
}

export function Help({ ticket, sessionId, onLayout, children }: {
  ticket: string;
  sessionId: string;
  onLayout: () => void;
  children: ReactNode;
}) {
  const [words, setWords] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/media", {
      method: "POST", signal: controller.signal, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ help: true, sessionId, ticket }),
    }).then(async response => {
      if (!response.ok) throw new Error();
      setWords(await response.json());
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [ticket, sessionId]);
  useLayoutEffect(() => {
    if (words || failed) onLayout();
  }, [words, failed, onLayout]);
  if (failed) return <><p role="alert">Couldn’t load the private message. Reload to try again.</p>{children}</>;
  if (!words) return null;
  return <><aside className="help">{linked(words)}</aside>{children}</>;
}
