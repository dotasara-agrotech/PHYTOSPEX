/* Cursor follower — see src/components/CursorFx.astro. Desktop mouse only. */
(() => {
    const fine = matchMedia("(hover: hover) and (pointer: fine)").matches;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const el = document.querySelector(".fx-cursor");
    if (!fine || calm || !el) return;
    document.documentElement.classList.add("fx-has-cursor");
    let x = 0, y = 0, cx = 0, cy = 0, raf = 0, on = false;
    const tick = () => {
      cx += (x - cx) * 0.18;
      cy += (y - cy) * 0.18;
      el.style.transform = `translate3d(${cx}px, ${cy}px, 0)`;
      raf = on || Math.abs(x - cx) + Math.abs(y - cy) > 0.5 ? requestAnimationFrame(tick) : 0;
    };
    addEventListener("pointermove", (e) => {
      x = e.clientX;
      y = e.clientY;
      const host = e.target.closest && e.target.closest("[data-cursor]");
      const spot = e.target.closest && e.target.closest(".fx-spot");
      if (spot) {
        const r = spot.getBoundingClientRect();
        spot.style.setProperty("--mx", `${x - r.left}px`);
        spot.style.setProperty("--my", `${y - r.top}px`);
      }
      if (host && !on) {
        el.textContent = host.dataset.cursor;
        cx = x;
        cy = y;
      }
      on = !!host;
      el.classList.toggle("is-on", on);
      if (!raf) raf = requestAnimationFrame(tick);
    }, { passive: true });
    // The whole card is the target the label promises, so a click anywhere on
    // it follows its first link.
    addEventListener("click", (e) => {
      const host = e.target.closest && e.target.closest("[data-cursor]");
      if (!host || e.target.closest("a, button")) return;
      if (host.dataset.href) location.href = host.dataset.href;
      else host.querySelector("a[href]")?.click();
    });
    document.addEventListener("pointerleave", () => {
      on = false;
      el.classList.remove("is-on");
    });
  })();
