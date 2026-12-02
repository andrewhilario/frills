// Twitch chatter profile pictures for the chat overlay, as a file of its own. The overlay loads it (a script tag)
// only when reading Twitch chat (or Both) with "Use profile pictures" enabled, so /overlay/ stays under its gzip budget.

import { attachTwitchChatAvatars } from "./twitch-avatars.js";

if (globalThis.frillsFeed) attachTwitchChatAvatars(globalThis.frillsFeed, { hydrateExisting: true });
