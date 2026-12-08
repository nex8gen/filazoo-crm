import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import * as React from "react";
import { JSDOM } from "jsdom";
import ts from "typescript";
import * as chatMedia from "../lib/ai/chat-partner-media.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "https://crm.test", pretendToBeVisual: true });
const { window } = dom;
const { document } = window;
for (const key of ["window", "document", "navigator", "HTMLElement", "Event"] as const) {
  Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? window : window[key] });
}
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true });
const { createRoot } = await import("react-dom/client");
const require = createRequire(import.meta.url);
const exports = {} as typeof import("../components/ai-partner.tsx");
const code = ts.transpileModule(readFileSync(new URL("../components/ai-partner.tsx", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
vm.runInNewContext(code, {
  exports, window, document, MutationObserver: window.MutationObserver,
  require: (name: string) => {
    if (name.endsWith(".css")) return { default: {} };
    if (name === "@/lib/ai/chat-partner-media") return chatMedia;
    return require(name);
  },
});

let animationRequests = 0;
let animationUrls = 0;

async function mount({ deviceReduced = false, crmReduced = false, alpha = 0, rejectPlayback = false, expectedFallback = "/ai-partners/chat/greeting-motion.webp" } = {}) {
  const motion = new window.EventTarget();
  window.matchMedia = () => Object.assign(motion, { matches: deviceReduced }) as unknown as MediaQueryList;
  document.documentElement.dataset.reduceMotion = String(crmReduced);
  let plays = 0, pauses = 0;
  const timers = new Map<number, { delay: number; callback: () => void }>();
  const releasedUrls: string[] = [];
  let nextTimerId = 0;
  window.setTimeout = (callback: () => void, delay = 0) => {
    const id = ++nextTimerId;
    timers.set(id, { delay, callback });
    return id;
  };
  window.clearTimeout = (id?: number) => { if (id !== undefined) timers.delete(id); };
  window.fetch = async input => {
    assert.equal(input, expectedFallback);
    animationRequests++;
    return Object.assign(new Response(), { blob: async () => new Blob(["animation"]) });
  };
  window.URL.createObjectURL = () => `blob:https://crm.test/${++animationUrls}`;
  window.URL.revokeObjectURL = url => { releasedUrls.push(url); };
  window.HTMLMediaElement.prototype.play = async () => {
    plays++;
    if (rejectPlayback) throw Error("Playback blocked");
  };
  window.HTMLMediaElement.prototype.pause = () => { pauses++; };
  const canvasContext = {
    drawImage() {},
    getImageData: () => ({ data: [1, 2, 3, alpha] }),
  };
  window.HTMLCanvasElement.prototype.getContext = () => canvasContext as unknown as ReturnType<HTMLCanvasElement["getContext"]>;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  type Props = React.ComponentProps<typeof exports.AiPartner>;
  return {
    render: async (props: Props) => React.act(async () => root.render(React.createElement(exports.AiPartner, props))),
    fire: async (type: string, target = "video") => React.act(async () => host.querySelector(target)?.dispatchEvent(new window.Event(type))),
    fireTimer: async (delay: number) => {
      const timer = [...timers].find(([, scheduled]) => scheduled.delay === delay);
      assert.ok(timer, `Expected a timer for ${delay}ms`);
      timers.delete(timer[0]);
      await React.act(async () => timer[1].callback());
    },
    timerDelays: () => [...timers.values()].map(timer => timer.delay),
    setCrmReduced: async () => React.act(async () => { document.documentElement.dataset.reduceMotion = "true"; }),
    video: () => host.querySelector("video"),
    animation: () => host.querySelector("img"),
    releasedUrls,
    partner: () => host.querySelector('[data-ai-partner][aria-hidden="true"]'),
    poster: () => host.querySelector<HTMLElement>('[data-ai-partner] span')?.style.backgroundImage,
    get plays() { return plays; },
    get pauses() { return pauses; },
    close: async () => { await React.act(async () => root.unmount()); host.remove(); },
  };
}

const chatWelcome = { role: "chat", welcome: true, animate: true } as const;

test("compact and still-only partner surfaces don't request a video", async () => {
  const ui = await mount();
  try {
    for (const props of [{ role: "agent", animate: true, compact: true }, { role: "agent", state: "working" }, { ...chatWelcome, compact: true }, { role: "chat", state: "responding" }] as const) {
      await ui.render(props);
      assert.equal(ui.video(), null);
    }
    assert.match(ui.poster() ?? "", /responding-poster\.webp/);
    await ui.render(chatWelcome);
    const video = ui.video();
    assert.ok(video);
    assert.equal(ui.partner()?.getAttribute("data-chat-clip"), "greeting");
    assert.equal(video.getAttribute("src"), "/ai-partners/chat/greeting.webm");
    assert.equal(video.muted, true);
    assert.equal(video.playsInline, true);
    assert.equal(video.loop, false);
    assert.equal(video.controls, false);
    assert.equal(ui.plays, 0);
  } finally { await ui.close(); }
});

test("draft input switches the greeting to the listening clip and stops the wave", async () => {
  const ui = await mount();
  try {
    await ui.render(chatWelcome);
    await ui.fire("canplay");
    await ui.fire("playing");
    await ui.render({ ...chatWelcome, state: "listening" });
    assert.equal(ui.partner()?.getAttribute("data-state"), "listening");
    assert.equal(ui.video()?.getAttribute("src"), "/ai-partners/chat/listening.webm");
    assert.equal(ui.video()?.loop, true);
    assert.equal(ui.pauses, 1);
  } finally { await ui.close(); }
});

test("Chat selects the right clip and reuses the thinking video during lookup", async () => {
  const ui = await mount();
  try {
    await ui.render({ role: "chat", animate: true, state: "thinking" });
    const video = ui.video();
    assert.equal(video?.getAttribute("src"), "/ai-partners/chat/thinking.webm");
    await ui.render({ role: "chat", animate: true, state: "searching" });
    assert.equal(ui.video(), video);
    assert.equal(ui.partner()?.getAttribute("data-state"), "searching");
    for (const state of ["responding", "clarifying", "error", "ready"] as const) {
      await ui.render({ role: "chat", animate: true, state });
      assert.equal(ui.video()?.getAttribute("src"), `/ai-partners/chat/${state}.webm`);
      assert.equal(ui.video()?.loop, state === "responding" || state === "ready");
    }
  } finally { await ui.close(); }
});

test("Agent plays its welcome and activity clips as the live state changes", async () => {
  const ui = await mount();
  const agent = { role: "agent", animate: true } as const;
  try {
    await ui.render({ ...agent, welcome: true });
    const greeting = ui.video();
    assert.ok(greeting);
    assert.equal(greeting.getAttribute("src"), "/ai-partners/agent/greeting.webm");
    assert.equal(greeting.muted, true);
    assert.equal(greeting.playsInline, true);
    assert.equal(greeting.loop, false);

    await ui.render({ ...agent, state: "listening" });
    assert.equal(ui.video()?.getAttribute("src"), "/ai-partners/agent/ready.webm");
    assert.equal(ui.pauses, 1);
    await ui.render({ ...agent, state: "thinking" });
    const thinking = ui.video();
    assert.equal(thinking?.getAttribute("src"), "/ai-partners/agent/thinking.webm");
    for (const state of ["searching", "planning"] as const) {
      await ui.render({ ...agent, state });
      assert.equal(ui.video(), thinking);
    }
    for (const state of ["working", "responding"] as const) {
      await ui.render({ ...agent, state });
      assert.equal(ui.partner()?.getAttribute("data-agent-clip"), state);
      assert.equal(ui.video()?.getAttribute("src"), `/ai-partners/agent/${state}.webm`);
      assert.match(ui.poster() ?? "", new RegExp(`/agent/${state}-poster\\.webp`));
      assert.equal(ui.video()?.loop, true);
    }
    await ui.render({ ...agent, state: "error" });
    assert.equal(ui.video(), null);
    assert.match(ui.poster() ?? "", /agent\/thinking-poster\.webp/);
  } finally { await ui.close(); }
});

test("Agent review and completion play once and hold a still for the current action", async () => {
  const ui = await mount();
  try {
    for (const [state, clip] of [["reviewing", "review"], ["clarifying", "review"], ["complete", "complete"]] as const) {
      const props = { role: "agent", state, animate: true, animationKey: state } as const;
      await ui.render(props);
      assert.equal(ui.video()?.getAttribute("src"), `/ai-partners/agent/${clip}.webm`);
      assert.equal(ui.video()?.loop, false);
      await ui.fire("canplay");
      await ui.fire("playing");
      await ui.fire("ended");
      await ui.render(props);
      assert.equal(ui.video(), null);
      assert.match(ui.poster() ?? "", new RegExp(`/agent/${clip}-poster\\.webp`));
      assert.deepEqual(ui.timerDelays(), []);
      await ui.render({ ...props, animationKey: `${state}-2` });
      assert.ok(ui.video());
    }
  } finally { await ui.close(); }
});

test("a clarification plays once, keeps its expression, and replays for a new question", async () => {
  const ui = await mount();
  const clarification = { role: "chat", state: "clarifying", animate: true } as const;
  try {
    await ui.render({ ...clarification, animationKey: "question-1" });
    await ui.fire("canplay");
    await ui.fire("playing");
    await ui.fire("ended");
    assert.equal(ui.video(), null);
    assert.match(ui.poster() ?? "", /clarifying-poster\.webp/);
    assert.deepEqual(ui.timerDelays(), []);
    await ui.render({ ...clarification, animationKey: "question-2" });
    assert.ok(ui.video());
  } finally { await ui.close(); }
});

test("a transparent clip restores the poster between automatic greetings", async () => {
  const ui = await mount();
  try {
    await ui.render(chatWelcome);
    const firstVideo = ui.video();
    await ui.fire("canplay");
    await ui.fire("canplay");
    assert.equal(ui.plays, 1);
    assert.equal(ui.video()?.dataset.playing, undefined);
    await ui.fire("playing");
    assert.equal(ui.video()?.dataset.playing, "true");
    await ui.fire("ended");
    assert.equal(ui.video(), null);
    assert.ok(ui.partner());
    await ui.render(chatWelcome);
    assert.equal(ui.plays, 1);
    assert.deepEqual(ui.timerDelays(), [15_000]);
    await ui.fireTimer(15_000);
    assert.ok(ui.video());
    assert.notEqual(ui.video(), firstVideo);
    await ui.fire("canplay");
    assert.equal(ui.plays, 2);
  } finally { await ui.close(); }
});

test("device and CRM reduced motion keep the transparent still without scheduling playback", async () => {
  for (const options of [{ deviceReduced: true }, { crmReduced: true }]) {
    const ui = await mount(options);
    try {
      await ui.render(chatWelcome);
      assert.equal(ui.video(), null);
      assert.equal(ui.animation(), null);
      assert.match(ui.poster() ?? "", /ready-poster\.webp/);
      assert.deepEqual(ui.timerDelays(), []);
      await ui.render({ role: "chat", animate: true, state: "listening" });
      assert.equal(ui.video(), null);
      assert.match(ui.poster() ?? "", /listening-poster\.webp/);
      await ui.render({ role: "agent", animate: true, state: "working" });
      assert.equal(ui.video(), null);
      assert.match(ui.poster() ?? "", /agent\/working-poster\.webp/);
    } finally { await ui.close(); }
  }
});

test("missing alpha, a rejected play, or a slow video starts the animated fallback", async () => {
  for (const failure of ["alpha", "play", "timeout"] as const) {
    const ui = await mount({ alpha: failure === "alpha" ? 255 : 0, rejectPlayback: failure === "play" });
    try {
      await ui.render(chatWelcome);
      if (failure === "timeout") await ui.fireTimer(2500);
      else await ui.fire("canplay");
      assert.equal(ui.video(), null);
      const src = ui.animation()?.getAttribute("src");
      assert.match(src ?? "", /^blob:https:\/\/crm\.test\//);
      assert.equal(ui.animation()?.dataset.playing, undefined);
      await ui.fire("load", "img");
      assert.equal(ui.animation()?.dataset.playing, "true");
      await ui.fireTimer(5055);
      assert.equal(ui.animation(), null);
      assert.deepEqual(ui.releasedUrls, [src]);
      assert.ok(ui.partner());
      assert.deepEqual(ui.timerDelays(), [15_000]);
      if (failure === "timeout") {
        await ui.fireTimer(15_000);
        assert.ok(ui.animation());
        assert.notEqual(ui.animation()?.getAttribute("src"), src);
      }
    } finally { await ui.close(); }
  }
  assert.equal(animationRequests, 1);
});

test("Agent falls back to its matching transparent animation when video alpha is unavailable", async () => {
  const ui = await mount({ alpha: 255, expectedFallback: "/ai-partners/agent/working-motion.webp" });
  try {
    await ui.render({ role: "agent", state: "working", animate: true });
    await ui.fire("canplay");
    assert.equal(ui.video(), null);
    assert.match(ui.animation()?.getAttribute("src") ?? "", /^blob:https:\/\/crm\.test\//);
    await ui.fire("load", "img");
    assert.equal(ui.animation()?.dataset.playing, "true");
  } finally { await ui.close(); }
});

test("enabling CRM reduced motion while the greeting plays pauses and hides it", async () => {
  const ui = await mount();
  try {
    await ui.render(chatWelcome);
    await ui.fire("canplay");
    await ui.fire("playing");
    await ui.setCrmReduced();
    assert.equal(ui.video(), null);
    assert.ok(ui.partner());
    assert.equal(ui.pauses, 1);
    assert.deepEqual(ui.timerDelays(), []);
  } finally { await ui.close(); }
});
