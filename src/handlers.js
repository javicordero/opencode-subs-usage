// RPC method handlers. Kept separate from the host import so tests can call them with mocks.
import { sanitizeSnapshot, errorProvider } from "./dto.js";
import { DTO_SCHEMA_VERSION, PROVIDER_IDS } from "./constants.js";

export function createHandlers(service, options = {}) {
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  async function get(input) {
    try {
      const result = await service.get(input || {});
      const clean = sanitizeSnapshot(result);
      if (clean) return clean;
    } catch {
      // Fall through to a safe error snapshot; details never leave the server.
    }
    const fetchedAt = new Date(now()).toISOString();
    return sanitizeSnapshot({
      schema: DTO_SCHEMA_VERSION,
      fetchedAt,
      stale: false,
      providers: PROVIDER_IDS.map((id) => errorProvider(id, "unknown", fetchedAt)),
    });
  }
  return { get };
}
