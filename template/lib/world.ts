/** The world to play: WORLD_URL, or the cave. */
export const WORLD = process.env.WORLD_URL || "https://cave.clockgrove.dev/mcp";

/** WORLD_LIVE=true lets players into the world's shared, live place instead of games of their own. */
export const LIVE = process.env.WORLD_LIVE === "true";
