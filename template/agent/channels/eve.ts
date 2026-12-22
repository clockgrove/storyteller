import { localDev, vercelOidc } from "eve/channels/auth";
import { eveChannel } from "eve/channels/eve";

import { playerFrom } from "../../lib/access.ts";

export default eveChannel({
  auth: [
    // Players who entered the access code.
    (request: Request) => {
      const player = playerFrom(request.headers.get("cookie"));
      return player
        ? { authenticator: "access-code", principalId: player, principalType: "user", attributes: {} }
        : null;
    },
    vercelOidc(),
    localDev(),
  ],
  // Each message waits its turn, so nobody's action is changed halfway.
  turnPolicy: "queue",
});
