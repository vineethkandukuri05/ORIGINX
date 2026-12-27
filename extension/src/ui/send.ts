import type { Request } from "../shared/messages";
import type { Reply } from "../shared/types";

export async function send<T>(req: Request): Promise<Reply<T>> {
  try {
    return ((await chrome.runtime.sendMessage(req)) as Reply<T> | undefined) ?? { ok: false, error: "No response from ORIGINX" };
  } catch {
    return { ok: false, error: "ORIGINX was updated. Reload this page." };
  }
}
