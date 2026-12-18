// Server half: loaded by opencode-cli (Bun). Exposes only the sanitised quota DTO over RPC.
import { Rpc } from "@opencode/plugin/rpc";
import { SERVER_PLUGIN_ID } from "./constants.js";
import { createQuotaRpc } from "./rpc.js";
import { createQuotaService } from "./service.js";
import { createHandlers } from "./handlers.js";

export default {
  id: SERVER_PLUGIN_ID,
  async setup(ctx) {
    const service = createQuotaService({
      integration: ctx && ctx.integration ? ctx.integration : null,
    });
    const definition = createQuotaRpc(Rpc);
    const handle = await ctx.rpc.register(definition, createHandlers(service));
    return async () => {
      try {
        if (handle && typeof handle.dispose === "function") await handle.dispose();
      } catch {
        // The host is disposing the plugin; nothing else to clean up.
      }
    };
  },
};
