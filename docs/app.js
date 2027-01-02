// The page works without this file: it adds the 3D arm, the shared play button, and the details on hover and tap.
(() => {
  const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const still = matchMedia("(prefers-reduced-motion: reduce)"), night = matchMedia("(prefers-color-scheme: dark)");
  const mouse = (fn) => (e) => { if (e.pointerType === "mouse") fn(e); };

  // One clock for the 3D arm and the video. In the run section the video leads and the arm follows; on the first screen the arm leads.
  const film = $(".cams video"), stages = $$("[data-stage]"), players = $$(".player"), parts = $(".parts"), tag = $(".tag");
  const rows = $$(".list details"), apart = $(".apart input");
  let arm, canvas, now = null, time = 0, playing = !still.matches, again, turn = 0, tick, shown = null, pinned = null;
  const name = () => now && now.dataset.stage;

  const clock = (s) => `0:${String(Math.floor(s)).padStart(2, "0")}`;
  const paint = (held) => {
    for (const p of players) {
      const range = $("input", p), button = $(".play", p);
      range.value = time; range.setAttribute("aria-valuetext", `${Math.floor(time)} of 41 seconds`);
      $(".clock", p).textContent = `${clock(time)} / 0:41`;
      button.classList.toggle("on", playing); button.setAttribute("aria-label", playing ? "Pause" : "Play");
      if (held == null) continue;
      $(".tools", p).hidden = false;
      $$(".boxes i", p).forEach((b, i) => b.classList.toggle("on", i < held));
      $(".count", p).textContent = `${held} of 4 tools in the box`;
    }
  };
  // Runs whichever of the two leads here, from the shared time.
  const sync = (scrub) => {
    clearTimeout(again);
    const run = name() === "run", mine = ++turn;
    if (run) film.preload = "auto"; // so a paused video shows the right frame too
    if (run && Math.abs(film.currentTime - time) > (scrub ? 0 : .15)) film.currentTime = time;
    // The browser may block autoplay: show Play again, unless something newer has happened since.
    if (run && playing) film.play().catch(() => { if (mine === turn) { playing = false; sync(); } }); else film.pause();
    if (arm) {
      if (name() !== "parts") arm.seek(time);
      if (name() === "hero" && playing) arm.play(); else arm.pause();
    }
    paint();
  };
  const ended = () => {
    clearTimeout(again);
    again = setTimeout(() => { if (playing && now && name() !== "parts") { time = 0; sync(); } }, 1500);
  };
  const follow = () => {
    cancelAnimationFrame(tick);
    if (name() !== "run" || film.paused) return;
    if (film.currentTime !== time) { time = film.currentTime; if (arm) arm.seek(time); paint(); }
    tick = requestAnimationFrame(follow);
  };
  film.addEventListener("play", follow);
  film.removeAttribute("controls");
  film.addEventListener("ended", ended);
  for (const p of players) {
    $(".play", p).addEventListener("click", () => { playing = !playing; if (playing && time > 40.8) time = 0; sync(); });
    $("input", p).addEventListener("input", (e) => { time = +e.target.value; sync(true); });
  }
  still.addEventListener("change", () => { if (still.matches) { playing = false; sync(); } });

  // The canvas moves to the section on screen, and takes that section's colors.
  const rgb = (s) => (String(s).match(/[\d.]+/g) || [185, 104, 62]).slice(0, 3).map((x) => x / 255); // "auto" gets the house orange
  const colors = (view) => {
    const c = getComputedStyle(view), bg = rgb(c.backgroundColor);
    return { bg, ink: rgb(c.color), paper: rgb(c.caretColor), accent: rgb(c.accentColor), dark: bg[0] < .5 ? 1 : 0 };
  };
  const place = () => {
    if (!arm) return;
    const view = $(".view", now), here = name() === "parts";
    if (canvas.parentElement !== view) {
      canvas.parentElement.classList.remove("live");
      view.append(canvas); view.classList.add("live");
    }
    arm.theme(colors(view)); arm.pose(view.dataset.pose);
    arm.explode(here ? apart.value / 100 : 0); arm.focus(here ? shown : null);
    label();
  };
  const seen = new Map(stages.map((s) => [s, 0]));
  const look = new IntersectionObserver((list) => {
    for (const x of list) seen.set(x.target.closest("[data-stage]"), x.intersectionRect.height);
    const [best, height] = [...seen].reduce((a, b) => (b[1] > a[1] ? b : a));
    if (!height) { now = null; sync(); return; }
    if (best === now || (now && seen.get(now) >= height)) return;
    now = best; place(); sync();
  }, { threshold: Array.from({ length: 21 }, (_, i) => i / 20) });
  for (const s of stages) look.observe($(".stage", s) || $(".view", s));

  // Anatomy: the list and the model point at the same part.
  const point = (g) => {
    shown = g;
    if (arm && name() === "parts") arm.focus(g);
    if (g) $("span", tag).textContent = $(`[data-g="${g}"] summary span`).textContent;
  };
  for (const d of rows) {
    const s = $("summary", d);
    s.addEventListener("pointerenter", mouse(() => point(d.dataset.g)));
    s.addEventListener("pointerleave", mouse(() => point(pinned)));
    s.addEventListener("focus", () => { if (s.matches(":focus-visible")) point(d.dataset.g); });
    s.addEventListener("blur", () => point(pinned));
    d.addEventListener("toggle", () => {
      if (d.open) { for (const o of rows) if (o !== d) o.open = false; pinned = d.dataset.g; }
      else if (pinned === d.dataset.g) pinned = null;
      point(pinned);
    });
  }
  point(pinned = $(".list details[open]").dataset.g);
  const picked = (g) => {
    if (name() !== "parts") return;
    const d = g && $(`.list [data-g="${g}"]`);
    if (!d) { for (const o of rows) o.open = false; return; }
    d.open = true; d.scrollIntoView({ block: "nearest" });
  };
  apart.addEventListener("input", () => arm.explode(apart.value / 100));
  // The name sits above the arm, with a line down to the part.
  const label = () => {
    const at = arm && shown && name() === "parts" && arm.project(shown);
    tag.classList.toggle("on", Boolean(at));
    tag.classList.toggle("all", shown === "servos" || shown === "printed"); // spread over the whole arm, so no single point
    if (at) {
      const w = tag.parentElement.clientWidth, half = $("span", tag).offsetWidth / 2;
      tag.style.transform = `translateX(${at[0]}px)`; tag.style.height = `${Math.max(0, at[1] - 10)}px`;
      tag.style.setProperty("--shift", `${Math.max(8, Math.min(at[0] - half, w - 2 * half - 8)) - at[0]}px`);
    }
  };

  const start = async () => {
    canvas = document.createElement("canvas");
    try {
      canvas.tabIndex = 0; canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", "3D model of the robot arm. Use the arrow keys to turn it.");
      const view = $(".hero .view"); view.append(canvas);
      const model = await window.Arm3D.mount(canvas, {
        data: "arm3d/arm.json", track: "arm3d/track.json", theme: colors(view), onPick: picked,
        onFrame: (f) => {
          if (!arm || !now) return;
          if (name() === "parts") { label(); return; }
          if (name() === "hero") { time = f.time; if (playing && !f.playing && f.time >= f.duration) ended(); }
          paint(f.holding);
        },
      });
      arm = model;
      document.documentElement.classList.add("ready"); view.classList.add("live");
      if (now) place();
      sync();
    } catch (e) { arm = null; canvas.remove(); } // no WebGL: the still pictures stay, and the video keeps its play button
  };
  start(); paint();
  night.addEventListener("change", () => { if (now) place(); });

  // Test layouts
  const show = (r) => {
    const p = $("#peek");
    p.src = `media/layouts/${r.value}.webp`;
    p.alt = `Overhead photo of layout ${r.value}, with the tools on the table`;
    $("#peek-a").textContent = `Layout ${r.value}: ${r.dataset.got} of 4 tools${r.dataset.got === "4" ? ", a full pass" : ""}`;
    $("#peek-b").textContent = `How the table looked at the start. Zone: ${r.dataset.zone}`;
  };
  const chosen = () => show($("[name=layout]:checked"));
  for (const t of $$(".tile")) { t.addEventListener("pointerenter", mouse(() => show($("input", t)))); t.addEventListener("change", chosen); }
  $(".zones").addEventListener("pointerleave", chosen);
  // Fetch every photo when someone reaches the tiles, so a photo doesn't lag its caption
  for (const e of ["pointerenter", "focusin"]) $(".zones").addEventListener(e, () => { for (const r of $$("[name=layout]")) new Image().src = `media/layouts/${r.value}.webp`; }, { once: true });
  $(".zones").disabled = false; chosen();

  // Contents menu and the current section
  const menu = $(".menu"), links = $$(".pages a, .menu nav a"), sections = $$("main > section[id]");
  menu.addEventListener("click", (e) => { if (e.target.closest("a")) menu.open = false; });
  addEventListener("click", (e) => { if (!e.target.closest(".menu")) menu.open = false; });
  addEventListener("keydown", (e) => { if (e.key === "Escape" && menu.open) { menu.open = false; $("summary", menu).focus(); } });
  const where = () => {
    const at = sections.filter((s) => s.getBoundingClientRect().top < innerHeight * .4).pop();
    for (const a of links) if (at && a.hash === "#" + at.id) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current");
  };
  addEventListener("scroll", where, { passive: true }); where();
})();
