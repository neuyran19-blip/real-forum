(() => {
  'use strict';
  if (document.getElementById('west-forum-snow')) return;
  const logo = 'assets/logo-bear.png';
  function decorate(root) {
    if (!(root instanceof Element || root instanceof Document)) return;
    const nodes = selector => [
      ...(root instanceof Element && root.matches(selector) ? [root] : []),
      ...root.querySelectorAll(selector),
    ];
    for (const avatar of nodes('.avatar:not(.west-holiday-avatar)')) {
      avatar.classList.remove('west-snow-avatar');
      avatar.querySelectorAll('.west-avatar-snow').forEach(cap => cap.remove());
      avatar.classList.add('west-holiday-avatar');
      const frame = document.createElement('span');
      frame.className = 'west-avatar-frame';
      frame.setAttribute('aria-hidden', 'true');
      const year = document.createElement('span');
      year.className = 'west-avatar-year';
      const digits = document.createElement('span');
      digits.className = 'west-avatar-digits';
      digits.textContent = '2027';
      year.append(digits);
      year.setAttribute('aria-hidden', 'true');
      avatar.append(frame, year);
    }
    for (const panel of nodes('.block-container:not(.west-snow-panel)')) {
      if (panel.parentElement?.closest('.block-container')) continue;
      panel.classList.add('west-snow-panel');
      const cap = document.createElement('span');
      cap.className = 'west-panel-snow';
      cap.setAttribute('aria-hidden', 'true');
      panel.append(cap);
    }
    for (const image of nodes('.west-brand img:not(.west-winter-brand), .p-header-logo img:not(.west-winter-brand), .p-nav-smallLogo img:not(.west-winter-brand)')) {
      image.classList.add('west-winter-brand');
      image.src = logo;
      image.removeAttribute('srcset');
    }
  }
  decorate(document);
  const pending = new Set();
  let decorationFrame = 0;
  const observer = new MutationObserver(records => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node instanceof Element && !node.matches('.west-avatar-frame, .west-avatar-year, .west-panel-snow, #west-forum-snow')) pending.add(node);
      }
    }
    if (!pending.size || decorationFrame) return;
    decorationFrame = requestAnimationFrame(() => {
      decorationFrame = 0;
      for (const root of pending) if (root.isConnected) decorate(root);
      pending.clear();
    });
  });
  observer.observe(document.body, { childList: true, subtree: true });

  const canvas = document.createElement('canvas');
  canvas.id = 'west-forum-snow';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.append(canvas);
  const context = canvas.getContext('2d', { alpha: true });
  if (!context) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let width = 0, height = 0, flakes = [], frame = 0, previous = 0;
  function resize() {
    width = innerWidth;
    height = innerHeight;
    const ratio = Math.min(devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    flakes = Array.from({ length: width < 650 ? 34 : 76 }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: 1.1 + Math.random() * 1.9,
      speed: 17 + Math.random() * 29,
      phase: Math.random() * Math.PI * 2,
      alpha: .45 + Math.random() * .5,
    }));
  }
  function draw(time) {
    frame = 0;
    if (document.hidden) return;
    if (previous && time - previous < 32) { frame = requestAnimationFrame(draw); return; }
    const delta = (previous ? Math.min((time - previous) / 1000, .06) : 0) * (reduced.matches ? .4 : 1);
    previous = time;
    context.clearRect(0, 0, width, height);
    for (const flake of flakes) {
      flake.y += flake.speed * delta;
      flake.x += 3 * delta;
      if (flake.y > height + 5) { flake.y = -5; flake.x = Math.random() * width; }
      if (flake.x > width + 5) flake.x = -5;
      if (flake.x < -5) flake.x = width + 5;
      context.globalAlpha = flake.alpha;
      context.fillStyle = '#ffffff';
      context.beginPath();
      const sway = Math.sin(time * (reduced.matches ? .0004 : .0012) + flake.phase) * (reduced.matches ? 8 : 12 + flake.r * 5);
      context.arc(flake.x + sway, flake.y, flake.r, 0, Math.PI * 2);
      context.fill();
    }
    frame = requestAnimationFrame(draw);
  }
  function resume() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    previous = 0;
    if (!document.hidden) frame = requestAnimationFrame(draw);
    else context.clearRect(0, 0, width, height);
  }
  addEventListener('resize', resize, { passive: true });
  document.addEventListener('visibilitychange', resume);
  reduced.addEventListener('change', resume);
  resize();
  resume();
})();
