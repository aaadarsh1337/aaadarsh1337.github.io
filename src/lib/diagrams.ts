// Mermaid diagrams for writeups and blog posts (both use Article.astro).
//
//   · drawn lazily: mermaid itself is only downloaded when a diagram is about to scroll into view
//   · themed from your CSS tokens, and redrawn when the theme changes
//   · every diagram type is themed (flowchart, sequence, state, class, ER, gantt, pie, journey, timeline, mindmap)
//   · if a diagram has a syntax error the author's source is shown instead, with a short note
//   · "expand" opens the diagram full screen with zoom and drag; "source" toggles the mermaid text
//   · securityLevel "strict" and htmlLabels off, so the strict Content-Security-Policy is untouched
//
// Markup comes from markdown.ts:
//   figure.diagram[data-mermaid] > figcaption.diagram__bar + div.diagram__view + pre.diagram__src > code

type Mermaid = typeof import("mermaid")["default"];

// Mermaid's SVG text splitter drops bare `<` / `>`: swap ASCII arrows inside quoted labels for typographic ones.
const safeSvgText = (code: string) =>
  code.replace(/"([^"\n]*)"/g, (_, s: string) =>
    `"${s.replace(/->/g, "→").replace(/<-/g, "←").replace(/>=/g, "≥").replace(/<=/g, "≤")}"`,
  );

const themeKey = () => `${document.documentElement.dataset.theme ?? "night"}|${document.documentElement.classList.contains("blood")}`;

function configure(mermaid: Mermaid) {
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string) => cs.getPropertyValue(name).trim();
  const isDark = document.documentElement.dataset.theme !== "dawn";
  const pie = ["--blue", "--sage", "--lantern", "--lily", "--dusk", "--tide"].map(v);
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    look: "classic",
    htmlLabels: false,
    flowchart: { useMaxWidth: true, htmlLabels: false, wrappingWidth: 430, curve: "basis", nodeSpacing: 32, rankSpacing: 46, padding: 15 },
    sequence: { useMaxWidth: true, mirrorActors: false, actorMargin: 48, messageMargin: 34, wrap: true, width: 150 },
    state: { useMaxWidth: true },
    class: { useMaxWidth: true },
    er: { useMaxWidth: true },
    gantt: { useMaxWidth: true, fontSize: 12, barHeight: 22, barGap: 5, topPadding: 44, leftPadding: 90 },
    journey: { useMaxWidth: true },
    timeline: { useMaxWidth: true },
    mindmap: { useMaxWidth: true },
    pie: { useMaxWidth: true },
    themeVariables: {
      darkMode: isDark,
      background: v("--bg-1"),
      fontFamily: v("--sans"),
      fontSize: "14px",
      // nodes and text
      primaryColor: v("--bg-2"),
      primaryTextColor: v("--fg"),
      primaryBorderColor: v("--rule-2"),
      secondaryColor: v("--bg-3"),
      secondaryTextColor: v("--fg"),
      secondaryBorderColor: v("--rule-2"),
      tertiaryColor: v("--bg"),
      tertiaryTextColor: v("--fg"),
      mainBkg: v("--bg-2"),
      nodeBorder: v("--rule-2"),
      textColor: v("--fg"),
      titleColor: v("--bone"),
      // arrows and labels
      lineColor: v("--blue"),
      arrowheadColor: v("--blue"),
      edgeLabelBackground: v("--bg-1"),
      clusterBkg: v("--bg"),
      clusterBorder: v("--rule"),
      // sequence diagrams
      actorBkg: v("--bg-2"),
      actorBorder: v("--rule-2"),
      actorTextColor: v("--fg"),
      actorLineColor: v("--rule-2"),
      signalColor: v("--blue"),
      signalTextColor: v("--fg"),
      labelBoxBkgColor: v("--bg-2"),
      labelBoxBorderColor: v("--rule-2"),
      labelTextColor: v("--fg"),
      loopTextColor: v("--fg-2"),
      noteBkgColor: v("--lily-wash") || v("--bg-3"),
      noteBorderColor: v("--lily"),
      noteTextColor: v("--fg"),
      activationBkgColor: v("--bg-3"),
      activationBorderColor: v("--blue"),
      sequenceNumberColor: v("--bg"),
      // state / class / ER
      labelColor: v("--fg"),
      altBackground: v("--bg-1"),
      attributeBackgroundColorOdd: v("--bg-1"),
      attributeBackgroundColorEven: v("--bg-2"),
      // gantt
      gridColor: v("--rule"),
      sectionBkgColor: v("--bg-2"),
      altSectionBkgColor: v("--bg-1"),
      sectionBkgColor2: v("--bg-3"),
      taskBkgColor: v("--blue"),
      taskTextColor: v("--bg"),
      taskTextLightColor: v("--bg"),
      taskTextDarkColor: v("--fg"),
      taskTextOutsideColor: v("--fg"),
      taskBorderColor: v("--blue"),
      activeTaskBkgColor: v("--sage"),
      activeTaskBorderColor: v("--sage"),
      doneTaskBkgColor: v("--bg-3"),
      doneTaskBorderColor: v("--rule-2"),
      critBkgColor: v("--lily"),
      critBorderColor: v("--lily"),
      todayLineColor: v("--lantern"),
      // pie
      pie1: pie[0], pie2: pie[1], pie3: pie[2], pie4: pie[3], pie5: pie[4], pie6: pie[5],
      pieTitleTextColor: v("--bone"),
      pieSectionTextColor: v("--bg"),
      pieLegendTextColor: v("--fg"),
      pieStrokeColor: v("--bg-1"),
      pieOuterStrokeColor: v("--rule"),
    },
  });
}

let seq = 0;

async function draw(mermaid: Mermaid, fig: HTMLElement) {
  const src = fig.querySelector(".diagram__src code")?.textContent?.trim() ?? "";
  const view = fig.querySelector<HTMLElement>(".diagram__view");
  if (!src || !view) return;
  const id = `mmd-${++seq}`;
  try {
    const { svg } = await mermaid.render(id, safeSvgText(src));
    view.innerHTML = svg;
    const el = view.querySelector<SVGSVGElement>("svg");
    if (el) {
      const vb = el.viewBox.baseVal;
      if (vb && vb.width > 0 && vb.height > 0) el.style.aspectRatio = `${vb.width} / ${vb.height}`;
      el.style.maxWidth = "100%";
      el.querySelectorAll<SVGRectElement>(".node rect").forEach((r) => { r.setAttribute("rx", "6"); r.setAttribute("ry", "6"); });
    }
    fig.removeAttribute("data-error");
    fig.dataset.ready = "";
    // wide diagrams start centred, so neither edge is hidden
    if (view.scrollWidth > view.clientWidth) view.scrollLeft = (view.scrollWidth - view.clientWidth) / 2;
  } catch (err) {
    console.error("mermaid render failed", err);
    // keep the author's source on the page and say so, rather than a blank box
    fig.dataset.error = "";
    delete fig.dataset.ready;
    document.querySelectorAll(`#d${id}, #${id}`).forEach((n) => n.remove()); // mermaid leaves its error graphic in <body>
  }
}

/** Full-screen viewer: zoom with the buttons, drag to pan, Esc or the backdrop to close. */
function viewer(fig: HTMLElement) {
  const svg = fig.querySelector<SVGSVGElement>(".diagram__view svg");
  if (!svg) return;
  const dlg = document.createElement("dialog");
  dlg.className = "dview";
  dlg.setAttribute("aria-label", "Diagram, full screen");
  dlg.innerHTML = `
    <div class="dview__bar">
      <span class="dview__title"></span>
      <span class="dview__tools">
        <button type="button" data-z="out" aria-label="Zoom out">\u2212</button>
        <button type="button" data-z="fit">Fit</button>
        <button type="button" data-z="in" aria-label="Zoom in">+</button>
        <button type="button" data-z="close">Close</button>
      </span>
    </div>
    <div class="dview__stage" tabindex="0"></div>`;
  dlg.querySelector(".dview__title")!.textContent = fig.querySelector(".diagram__kind")?.textContent ?? "Diagram";
  const stage = dlg.querySelector<HTMLElement>(".dview__stage")!;
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.removeAttribute("style");
  copy.removeAttribute("height");
  stage.append(copy);
  document.body.append(dlg);

  const vb = svg.viewBox.baseVal;
  const natural = vb && vb.width > 0 ? vb.width : svg.getBoundingClientRect().width;
  let zoom = 1;
  const fit = () => Math.min(2, Math.max(0.3, (stage.clientWidth - 32) / natural));
  // on a phone, fitting a big diagram to the width makes the text unreadable: open it larger and let people pan
  const start = () => (stage.clientWidth < 700 ? Math.max(fit(), 0.85) : fit());
  const apply = () => { copy.style.width = `${Math.round(natural * zoom)}px`; copy.style.maxWidth = "none"; };
  dlg.addEventListener("click", (e) => {
    const z = (e.target as HTMLElement).closest<HTMLElement>("[data-z]")?.dataset.z;
    if (z === "close" || e.target === dlg) dlg.close();
    else if (z === "in") { zoom = Math.min(zoom * 1.25, 6); apply(); }
    else if (z === "out") { zoom = Math.max(zoom / 1.25, 0.2); apply(); }
    else if (z === "fit") { zoom = fit(); apply(); }
  });
  dlg.addEventListener("close", () => dlg.remove());
  // drag to pan (touch uses the browser's own scrolling)
  let drag: { x: number; y: number; l: number; t: number } | null = null;
  stage.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch") return;
    drag = { x: e.clientX, y: e.clientY, l: stage.scrollLeft, t: stage.scrollTop };
    stage.setPointerCapture(e.pointerId);
    stage.classList.add("is-drag");
  });
  stage.addEventListener("pointermove", (e) => { if (drag) { stage.scrollLeft = drag.l - (e.clientX - drag.x); stage.scrollTop = drag.t - (e.clientY - drag.y); } });
  const end = () => { drag = null; stage.classList.remove("is-drag"); };
  stage.addEventListener("pointerup", end);
  stage.addEventListener("pointercancel", end);

  dlg.showModal();
  zoom = start();
  apply();
}

export function initDiagrams() {
  const figs = [...document.querySelectorAll<HTMLElement>("figure.diagram[data-mermaid]")];
  if (!figs.length) return;

  // buttons work before mermaid has loaded (source), or after (expand)
  document.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-diagram-src], [data-diagram-open]");
    const fig = btn?.closest<HTMLElement>("figure.diagram");
    if (!btn || !fig) return;
    if ("diagramSrc" in btn.dataset) {
      const on = fig.toggleAttribute("data-show-src");
      btn.textContent = on ? "diagram" : "source";
    } else viewer(fig);
  });

  let mermaidReady: Promise<Mermaid> | undefined;
  let lastTheme = "";
  const drawn = new Set<HTMLElement>();

  const load = () => (mermaidReady ??= import("mermaid").then(async ({ default: m }) => {
    await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 800))]);
    return m;
  }));

  const run = async (targets: HTMLElement[]) => {
    const mermaid = await load();
    const key = themeKey();
    if (key !== lastTheme) { lastTheme = key; configure(mermaid); }
    for (const fig of targets) { await draw(mermaid, fig); drawn.add(fig); }
  };

  // draw each diagram shortly before it scrolls into view
  const io = new IntersectionObserver((entries) => {
    const due = entries.filter((e) => e.isIntersecting).map((e) => e.target as HTMLElement);
    due.forEach((t) => io.unobserve(t));
    if (due.length) run(due);
  }, { rootMargin: "700px 0px" });
  figs.forEach((f) => io.observe(f));

  // theme changed: redraw the ones already drawn
  new MutationObserver(() => { if (drawn.size) { lastTheme = ""; run([...drawn]); } })
    .observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
}
