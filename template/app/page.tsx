import { headers } from "next/headers";

import { access, SHORTEST_CODE } from "../lib/access.ts";
import { Chat } from "./chat.tsx";

export default async function Page({ searchParams }: { searchParams: Promise<{ wrong?: string }> }) {
  const state = access((await headers()).get("cookie"));
  if (state === "in") return <Chat />;
  if (state === "not-set-up") {
    return (
      <main className="door">
        <h1>Almost ready</h1>
        <p>
          This chat stays closed until its owner chooses an access code. In your Vercel project, open Settings, then
          Environment Variables. Set <code>ACCESS_CODE</code> to {SHORTEST_CODE} characters or more, then redeploy.
        </p>
      </main>
    );
  }
  return (
    <main className="door">
      <h1>Enter the access code</h1>
      <p>The person who shared this page has it. If you deployed it, it is the ACCESS_CODE you chose.</p>
      <form action="/api/enter" method="post">
        <input aria-label="Access code" autoComplete="current-password" autoFocus name="code" required type="password" />
        <button type="submit">Play</button>
      </form>
      {(await searchParams).wrong ? <p role="alert">That code is not right. Try again.</p> : null}
    </main>
  );
}
