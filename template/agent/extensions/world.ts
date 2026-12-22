import world from "@clockgrove/world-host";

export default world({ url: process.env.WORLD_URL || "https://cave.clockgrove.dev/mcp" });
