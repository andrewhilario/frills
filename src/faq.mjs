// The questions. Written once here, used for the page and for the structured data, so they never disagree.
// `a` is HTML (links allowed); `text` is what search engines get.

export function faq({ kb, waitlistUrl, helperUrl, relayUrl, plus = false }) {
  // Where to get the TikTok helper: a link once there is a download, a way to hear about it until then, nothing invented in between.
  const getHelper = helperUrl
    ? ` <a href="${helperUrl}" rel="noopener">Get the helper</a>.`
    : waitlistUrl
      ? ` There is no download yet. Want to know when it is ready? <a href="${waitlistUrl}" rel="noopener">Join the waitlist</a>.`
      : " There is no download yet. We will link it from the TikTok guide when it is ready.";
  const items = [
    {
      q: "Is Frills really free?",
      a: plus
        ? "Yes. Every look and every setting is free, with no limits and no account, and what is free stays free. Frills Plus is a paid extra for things that cost money to run, like AI voices for the talking pet, and we say so up front. The <a href=\"/plus/\">Frills Plus page</a> says what it is and how to cancel."
        : "Yes. Every look and every setting is free, with no limits and no account. If we ever add a paid plan, it will be for extras that cost money to run, like syncing your looks between computers, and we will say so up front.",
    },
    {
      q: "Does it work with TikTok LIVE?",
      a: relayUrl
        ? `Yes. TikTok has no official chat connection for overlays, so Frills reads your LIVE’s public chat for you, without logging in to TikTok. Open the editor, pick TikTok and type your @name: it works right in your browser through a free relay (beta) that we run, so there is nothing to install. The relay has a limited number of spots and a shared 24-hour limit on distinct TikTok LIVE rooms, so you may wait in line when it is busy or wait for daily room slots to roll over — or run the optional free PC helper on your own computer for unlimited rooms. The <a href="/guides/tiktok/">TikTok guide</a> has the steps and details.`
        : `Yes. TikTok has no official way for overlays to read chat, so Frills uses a small free helper that runs on your own PC. It reads your LIVE’s public chat without logging in to TikTok and passes it to your overlay. The helper is still in testing. The <a href="/guides/tiktok/">TikTok guide</a> shows how it works.${getHelper}`,
    },
    {
      q: "Does it work with Twitch?",
      a: "Yes, and it needs nothing installed. Type your channel name and your browser reads the public chat, the way a viewer’s does.",
    },
    {
      q: "Can I show my TikTok and Twitch chat together?",
      a: "Yes—and not only chat. Eleven Frills overlays (<a href=\"/editor/\">chat</a>, <a href=\"/alerts/\">alerts</a>, <a href=\"/gifts/\">recent gifts &amp; support</a>, <a href=\"/jar/\">gift &amp; bits jar</a>, <a href=\"/goal/\">goals</a>, <a href=\"/timer/\">subathon timer</a>, <a href=\"/tts/\">talking pet TTS</a>, <a href=\"/wheel/\">spin the wheel</a>, <a href=\"/songs/\">song requests</a>, <a href=\"/gifters/\">top gifters</a> and <a href=\"/labels/\">rotating highlights</a>) support <strong>Both</strong> mode from one link, plus <a href=\"/start/\">Quick start</a> builds your matching set in one go. In chat, messages from both platforms arrive in the same speech bubbles with a small TikTok or Twitch icon before each name (you can turn the icon off), and moderator deletions stay on their own platform. Only <a href=\"/likers/\">top likers</a>, <a href=\"/gallery/\">gift gallery</a>, the <a href=\"/battle/\">battle scoreboard</a>, <a href=\"/hearts/\">floating hearts</a> and the <a href=\"/counter/\">live viewer &amp; like counter</a> are TikTok LIVE only.",
    },
    {
      q: "Do I need an account?",
      a: plus
        ? "No. Your settings live in your browser and in the link you copy, and nothing free needs an account. An account exists only for Frills Plus: you sign in with a link we email you, with no password. Frills keeps a few other things in a small database, but only ones you choose to send it: feedback, and any image, GIF or sound you upload for alerts. The <a href=\"/privacy/\">privacy page</a> lists all of it."
        : "No. Your settings live in your browser and in the link you copy. Frills keeps a few things in a small database, but only ones you choose to send it: feedback, and any image, GIF or sound you upload for alerts. The <a href=\"/privacy/\">privacy page</a> lists all of it.",
    },
    {
      q: "How does it read my chat?",
      a: `${relayUrl ? "On TikTok, a free relay we run reads your LIVE’s public chat and passes it to your overlay. The relay keeps none of it." : "On TikTok, the helper on your PC reads your LIVE’s public chat and passes it to the overlay on that same PC."} On Twitch, your browser joins your channel’s public chat without logging in. Either way it can only read: it can’t post and it can’t moderate. Neither company documents these ways of reading chat, so one of them can change without warning. If that happens the overlay says so instead of staying blank, and for Twitch we would switch to Twitch login and say so here.`,
    },
    {
      q: "Do profile pictures show?",
      a: "Yes, on both TikTok and Twitch: each chatter’s own picture sits in the round badge beside their message (and on alerts, top gifters and highlights). You can turn pictures off under More options, because viewers choose their own pictures. Twitch pictures are looked up through Frills without needing a Twitch login.",
    },
    {
      q: "Will it slow down my stream?",
      a: `The overlay is one small web page, about ${kb} KB with its code, and it draws only a handful of messages at a time, even when chat is fast. We haven’t benchmarked it against other tools, so we won’t claim it’s lighter.${relayUrl ? "" : " On TikTok the helper is a second small program running beside OBS."}`,
    },
    {
      q: "What happens when a moderator deletes a message?",
      a: `On Twitch it disappears from the overlay too, and a timeout or a ban removes everything that person said. ${relayUrl ? "On TikTok Frills passes on deletions as well" : "The TikTok helper passes on deletions as well"}, but we have only tried that with practice chat so far.`,
    },
    {
      q: "Is it safe, and is it allowed?",
      a: `Frills only reads public chat and never asks for your password. It keeps no chat and ${plus ? "needs no account (an account exists only for Frills Plus)" : "has no accounts"}; what it does store is short and listed on the <a href=\"/privacy/\">privacy page</a> (feedback you send, files you upload for alerts, and new Twitch followers’ names for one day if you use that feature). The one optional Twitch login, for follow alerts, happens on Twitch’s own page. ${relayUrl ? "On TikTok it doesn’t log in to your account either." : "The TikTok helper doesn’t log in to your TikTok account either."} TikTok offers no official way for overlays to read chat, so every overlay tool uses an unofficial one, and TikTok could change or block it. Frills isn’t affiliated with Twitch or TikTok.`,
    },
    {
      q: "Does Frills have alerts, a last gifts list, goals and top likers?",
      a: "Yes—Frills has 21 free overlays for TikTok LIVE, Twitch and Both, with no account. Alongside <a href=\"/editor/\">chat</a> and <a href=\"/alerts/\">alerts</a> (TikTok follows, gifts and shares; Twitch subs, gifted subs, bits, raids and optional follows), you can add a <a href=\"/jar/\">gift &amp; bits jar</a> (14 crystal designs in Small, Medium or Large), <a href=\"/wheel/\">spin the wheel</a>, <a href=\"/giveaway/\">giveaways</a>, <a href=\"/poll/\">live chat polls</a>, <a href=\"/throne/\">Throne King</a>, <a href=\"/goal/\">goal bars</a>, <a href=\"/timer/\">subathon timer</a>, <a href=\"/tts/\">talking pet TTS</a>, <a href=\"/songs/\">song requests (!sr) with Spotify</a>, <a href=\"/gifts/\">recent gifts &amp; support</a>, <a href=\"/gifters/\">top gifters</a>, <a href=\"/labels/\">rotating highlights</a>, <a href=\"/outline/\">stream outlines &amp; borders</a> (9:16 TikTok &amp; 16:9 Twitch/OBS), <a href=\"/actions/\">OBS &amp; VTube Studio actions</a> (including 10 free automatic + unlimited manual avatar sticky notes), plus TikTok LIVE <a href=\"/likers/\">top likers</a>, <a href=\"/gallery/\">gift gallery</a>, <a href=\"/battle/\">battle scoreboard</a>, <a href=\"/hearts/\">floating hearts</a> and <a href=\"/counter/\">live counter</a>. See <a href=\"/overlays/\">all the overlays</a>, the <a href=\"/guides/alerts/\">alerts guide</a> and the <a href=\"/overlays/faq/\">overlays FAQ</a>.",
    },
    {
      q: "How do I add it to my stream?",
      a: "Paste your link into a Browser source in your streaming app. Some apps call it a web page or link source. The <a href=\"/guides/obs/\">setup guide</a> has every step for OBS, and other apps work the same way.",
    },
  ];
  return items.map((item) => ({ ...item, text: item.a.replace(/<[^>]+>/g, "") }));
}
