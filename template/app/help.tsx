import { type ReactNode, useEffect, useState } from "react";

export function helpIn(parts: readonly { type: string; output?: unknown }[]) {
  for (const { type, output } of parts) {
    if (type === "tool" && output && typeof output === "object" && "helpTicket" in output && typeof output.helpTicket === "string") {
      return output.helpTicket;
    }
  }
}

// Keep the original characters, including whitespace and punctuation around links.
function linked(words: string) {
  return words.split(/(https?:\/\/[^\s<>]*[^\s<>.,!?;:)]|\+?\d(?:[ ().-]*\d){2,14})/gi).map((part, i) => {
    if (i % 2 === 0) return part;
    const href = /^https?:/i.test(part) ? part : "tel:" + part.replace(/[^+\d]/g, "");
    return <a key={i} href={href} rel="noreferrer">{part}</a>;
  });
}

export function Help({ ticket, sessionId, children }: { ticket: string; sessionId: string; children: ReactNode }) {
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
  if (failed) return <><p role="alert">Couldn’t load the private message. Reload to try again.</p>{children}</>;
  if (!words) return null;
  return <><aside className="help">{linked(words)}</aside>{children}</>;
}
