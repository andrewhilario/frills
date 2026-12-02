// The Rotating Highlights editor page: configure sliding/rotational cards for Last Gift, Last Follower, Top Gifter, Top Liker (TikTok)
// and Last Follower, Last Sub, Last Bits, Top Sub Gifter, Top Bit Sender (Twitch), including optional in-editor Twitch Follow login.

import { LABELS, LabelBoard } from "./labels.js";
import { createLabelsView } from "./widgets-view.js";
import { startWidgetEditor } from "./widget-editor.js";
import { demoLabelEvents, fakeAlert, fakeLike, fakeStreak } from "./fake-alerts.js";
import { mountFollowBox } from "./twitch-follow-box.js";
import { resolveTwitchEventAvatar } from "./twitch-avatars.js";

let board = null;
let followBox = null;
let currentSettings = LABELS.defaults;
const TWITCH_LABEL_KINDS = ["sub", "subgift", "bits"];
const addLiveLabel = (event, fromTwitchFollow = false) => {
  if (!board) return;
  const isTwitch = fromTwitchFollow || TWITCH_LABEL_KINDS.includes(event?.kind);
  if (!currentSettings.avatar || !isTwitch || event?.avatar) { board.add(event); return; }
  resolveTwitchEventAvatar(event, { onLate: (url) => board?.setAvatar(event.user, url) }).then((enriched) => board?.add(enriched));
};

const editor = startWidgetEditor({
  widget: LABELS,
  storeKey: "frills:labels:v1",
  overlayPath: "/overlay/labels/",
  platforms: ["tiktok", "twitch", "both"],
  events: (p) => (p === "twitch" ? ["sub", "subgift", "bits"] : p === "both" ? ["gift", "follow", "like", "sub", "subgift", "bits"] : ["gift", "follow", "like"]),
  extraUrlParams: ({ platform }) => {
    const follows = followBox?.codeFor(platform);
    return follows ? { follows } : {};
  },
  idleHint: (p) => (p === "twitch"
    ? "Type your Twitch channel, or test each slide above. Log in below to include Twitch follows."
    : p === "both"
      ? "Type your TikTok @name and Twitch channel to rotate highlights from both streams in one card."
      : "Type your TikTok name, or frills_demo to see practice gifts and follows. The test buttons above work without connecting."),
  create(host, settings, ctx) {
    const view = createLabelsView(host);
    board = new LabelBoard(settings, {
      platform: ctx.platform(),
      onChange: (snap) => view.render(snap),
    });
    for (const seed of demoLabelEvents(ctx.platform())) board.add(seed);
    view.apply(settings);
    view.render(board.snapshot());

    currentSettings = settings;
    return {
      apply(next) {
        currentSettings = next;
        view.apply(next);
        board.setSettings(next);
      },
      onPlatform(platform) {
        board.setPlatform(platform);
        if (board.cards().length === 0) {
          for (const seed of demoLabelEvents(platform)) board.add(seed);
        }
        followBox?.sync();
      },
      onEvent: (event) => addLiveLabel(event),
      tests: {
        gift: () => board.add(fakeAlert("gift")),
        streak: () => {
          const cur = board.topStreak?.count || 0;
          board.add(fakeStreak({ count: Math.max(15, cur + 5) }));
          board.select("topStreak");
        },
        follow: () => board.add(fakeAlert("follow")),
        likes: () => board.add(fakeLike({ count: 25 })),
        sub: () => board.add(fakeAlert("sub", { resub: Math.random() < 0.45 })),
        subgift: () => board.add(fakeAlert("subgift")),
        bits: () => board.add(fakeAlert("bits")),
        next: () => board.next(),
        clear: () => board.clear(),
      },
    };
  },
});

followBox = mountFollowBox({
  getPlatform: () => editor.platform(),
  onFollow: (event) => addLiveLabel(event, true),
  onChanged: () => editor.refreshLink(),
});
followBox.sync();
editor.refreshLink();
