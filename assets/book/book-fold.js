/**
 * Mushaf book: page-fold engine. Draws a page being turned from one corner, as paper bends:
 * the fold line is the perpendicular bisector of the corner and the pointer, the part past the fold
 * is mirrored to show the back of the leaf, and shadows follow the fold.
 *
 * Coordinates are CSS pixels inside the .mb-pages box. The spine is at x = w
 * (centre of a spread, right edge of a single page).
 */
(function () {
  const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
  const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
  const mul = (a, k) => ({ x: a.x * k, y: a.y * k });
  const dot = (a, b) => a.x * b.x + a.y * b.y;
  const len = (a) => Math.hypot(a.x, a.y);

  // 2D affine [a b c d e f]: x' = a x + c y + e, y' = b x + d y + f
  function compose(A, B) {
    return [
      A[0] * B[0] + A[2] * B[1],
      A[1] * B[0] + A[3] * B[1],
      A[0] * B[2] + A[2] * B[3],
      A[1] * B[2] + A[3] * B[3],
      A[0] * B[4] + A[2] * B[5] + A[4],
      A[1] * B[4] + A[3] * B[5] + A[5],
    ];
  }

  function reflectLine(F, d) {
    const a = d.x * d.x - d.y * d.y;
    const b = 2 * d.x * d.y;
    const L = [a, b, b, -a, 0, 0];
    return [L[0], L[1], L[2], L[3], F.x - (L[0] * F.x + L[2] * F.y), F.y - (L[1] * F.x + L[3] * F.y)];
  }

  /** Clips a convex polygon to the half-plane where dot(X - M, n) * sign >= 0. */
  function clip(poly, M, n, sign) {
    const out = [];
    const side = (p) => dot(sub(p, M), n) * sign;
    for (let i = 0; i < poly.length; i += 1) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const sa = side(a);
      const sb = side(b);
      if (sa >= 0) out.push(a);
      if ((sa >= 0) !== (sb >= 0)) {
        const t = sa / (sa - sb);
        out.push(add(a, mul(sub(b, a), t)));
      }
    }
    return out;
  }

  function polyCss(points, dx = 0) {
    if (points.length < 3) return 'polygon(0 0, 0 0, 0 0)';
    return `polygon(${points.map((p) => `${(p.x - dx).toFixed(2)}px ${p.y.toFixed(2)}px`).join(', ')})`;
  }

  function el(cls) {
    const n = document.createElement('div');
    n.className = cls;
    return n;
  }

  /**
   * opts: {
   *   pagesEl, w, h,
   *   mode: 'fwd' | 'back' | 'single-fwd' | 'single-back',
   *   frontPaper,  // content of the leaf's visible face
   *   backPaper,   // content on the other side of the leaf
   *   corner: 'bottom' | 'top'
   * }
   */
  function create(opts) {
    const { pagesEl, w, h, mode } = opts;
    const cy = opts.corner === 'top' ? 0 : h;
    const spineX = w;
    const leafX0 = mode === 'back' ? w : 0;
    const C = mode === 'back' ? { x: 2 * w, y: cy } : { x: 0, y: cy };
    const end = mode === 'back' ? { x: 0, y: cy } : { x: 2 * w, y: cy };
    const backX = mode === 'back' ? 0 : w;
    const leafRect = [
      { x: leafX0, y: 0 },
      { x: leafX0 + w, y: 0 },
      { x: leafX0 + w, y: h },
      { x: leafX0, y: h },
    ];
    // Fully turned position = reflection across the spine; then translate to where the back page sits.
    const R0 = [-1, 0, 0, 1, 2 * spineX, 0];
    const T = [1, 0, 0, 1, backX, 0];
    const diag = Math.hypot(w, h);

    const root = el('mb-fold');
    const underShade = el('mb-fold-under');
    const underStrip = el('mb-fold-strip mb-fold-strip--under');
    underShade.style.left = `${leafX0}px`;
    underShade.style.width = `${w}px`;
    underShade.append(underStrip);

    const front = el('mb-fold-front');
    front.style.left = `${leafX0}px`;
    front.style.width = `${w}px`;
    front.append(opts.frontPaper);
    const frontStrip = el('mb-fold-strip mb-fold-strip--front');
    front.append(frontStrip);

    const backWrap = el('mb-fold-backwrap');
    const back = el('mb-fold-back');
    back.style.width = `${w}px`;
    back.append(opts.backPaper);
    const backStrip = el('mb-fold-strip mb-fold-strip--back');
    back.append(backStrip);
    backWrap.append(back);

    root.append(underShade, front, backWrap);
    pagesEl.append(root);

    function strip(node, F, n, thickness, dx = 0) {
      const ang = Math.atan2(n.y, n.x);
      node.style.width = `${Math.max(1, thickness)}px`;
      node.style.height = `${diag * 2}px`;
      node.style.transform = `translate(${(F.x - dx).toFixed(2)}px, ${F.y.toFixed(2)}px) rotate(${ang}rad) translateY(${-diag}px)`;
    }

    /** Keeps the leaf attached at the spine (it cannot stretch). */
    function constrain(P) {
      let p = { ...P };
      const pin = { x: spineX, y: cy };
      const pinFar = { x: spineX, y: h - cy };
      const v = sub(p, pin);
      if (len(v) > w) p = add(pin, mul(v, w / len(v)));
      const v2 = sub(p, pinFar);
      if (len(v2) > diag) p = add(pinFar, mul(v2, diag / len(v2)));
      return p;
    }

    let last = C;
    function set(Pin) {
      let P = constrain(Pin);
      if (len(sub(P, C)) < 0.5) P = add(C, { x: mode === 'back' ? -0.5 : 0.5, y: 0 });
      last = P;
      const M = mul(add(C, P), 0.5);
      const nRaw = sub(C, P);
      const n = mul(nRaw, 1 / len(nRaw)); // points to the corner side (the part being lifted)
      const d = { x: -n.y, y: n.x }; // fold direction
      const flap = clip(leafRect, M, n, 1);
      const rest = clip(leafRect, M, n, -1);

      front.style.clipPath = polyCss(rest, leafX0);
      const R = reflectLine(M, d);
      const B = compose(R, compose(R0, T));
      back.style.transform = `matrix(${B.map((x) => x.toFixed(4)).join(',')})`;
      const local = flap.map((p) => ({ x: 2 * spineX - p.x - backX, y: p.y }));
      back.style.clipPath = polyCss(local);

      const depth = len(nRaw) / 2; // distance corner -> fold
      const progress = Math.min(1, len(sub(P, C)) / (2 * w));
      const bend = Math.sin(Math.PI * Math.min(1, progress));
      // shadow cast on the page underneath, inside the revealed area
      underShade.style.clipPath = polyCss(flap, leafX0);
      strip(underStrip, M, n, Math.min(depth * 0.9, w * 0.45) * (0.4 + bend), leafX0);
      underStrip.style.opacity = String(0.35 + 0.65 * bend);
      // slight darkening of the leaf next to the fold
      strip(frontStrip, M, mul(n, -1), Math.min(depth * 0.35, w * 0.12) + 6, leafX0);
      frontStrip.style.opacity = String(0.5 * bend + 0.15);
      // curvature light on the back of the flap
      const Fl = { x: 2 * spineX - M.x - backX, y: M.y };
      const nl = { x: -n.x, y: n.y };
      strip(backStrip, Fl, nl, Math.min(depth * 0.8, w * 0.6) + 8);
      backStrip.style.opacity = String(0.55 + 0.45 * bend);
      backWrap.style.setProperty('--fold-shadow', `${(4 + 14 * bend).toFixed(1)}px`);
      return progress;
    }

    function animate(from, to, ms, easing = (t) => 1 - Math.pow(1 - t, 3)) {
      return new Promise((resolve) => {
        const t0 = performance.now();
        const lift = h * 0.16 * (opts.corner === 'top' ? -1 : 1);
        function frame(now) {
          const t = Math.min(1, (now - t0) / ms);
          const e = easing(t);
          const x = from.x + (to.x - from.x) * e;
          const y = from.y + (to.y - from.y) * e - Math.sin(Math.PI * e) * lift * (Math.abs(to.x - from.x) / (2 * w));
          set({ x, y });
          if (t < 1) requestAnimationFrame(frame);
          else resolve();
        }
        requestAnimationFrame(frame);
      });
    }

    function destroy() {
      root.remove();
    }

    set(mode === 'single-back' ? end : C);
    return {
      set,
      animate,
      destroy,
      C,
      end,
      get last() {
        return last;
      },
      startPoint: mode === 'single-back' ? end : C,
      finishPoint: mode === 'single-back' ? C : end,
      w,
      h,
    };
  }

  window.MushafBookFold = { create };
})();
