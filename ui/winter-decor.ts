const lampColors = ["#ff414d", "#ffbd29", "#22ea97", "#429cff", "#e673ff", "#ff7935"];
const branches = [
  "M0 0V-11M-3-8L0-5L3-8M-2-10L0-8L2-10",
  "M0 0V-11M-3-7L0-4L3-7M0-6L-2-8L0-11L2-8Z",
  "M0 0V-11M-4-9L0-5L4-9M-2-4L0-2L2-4",
];

export function setWinterDecor(enabled: boolean): void {
  if (document.body.hasAttribute("data-new-year") === enabled) return;
  document.body.toggleAttribute("data-new-year", enabled);
  const backdrop = document.querySelector<HTMLElement>(".pv-backdrop")!;
  if (!enabled) {
    backdrop.querySelector(".winter-decor")?.remove();
    return;
  }

  const decor = document.createElement("div");
  decor.className = "winter-decor";
  const wire = document.createElement("div");
  wire.className = "winter-wire";
  for (let i = 0; i < 36; i++) {
    const lamp = document.createElement("span");
    const position = (i % 6 + .5) / 6;
    lamp.style.top = `${2 + 40 * position * (1 - position)}px`;
    lamp.style.color = lampColors[i % lampColors.length];
    lamp.style.rotate = `${Math.sin(i * 2.4) * 16}deg`;
    lamp.style.animationDelay = `${-((36 - i) * .32)}s, ${-((36 - i) * .11)}s`;
    wire.append(lamp);
  }
  decor.append(wire);

  for (let i = 0; i < 54; i++) {
    const flake = document.createElement("div");
    flake.className = "winter-flake";
    const size = 10 + Math.random() * 14;
    const duration = 48 - size + Math.random() * 18;
    const x = i % 9 === 0 ? 2 : i % 9 === 1 ? 98 : Math.random() * 100;
    flake.style.left = `${x}%`;
    flake.style.setProperty("--sway", `${5 + Math.random() * 5}s`);
    flake.style.width = `${size}px`;
    flake.style.opacity = String(.26 + Math.random() * .42);
    flake.style.animationDuration = `${duration}s`;
    flake.style.animationDelay = `${-duration * (i + Math.random()) / 54}s`;
    flake.style.setProperty("--drift", `${(Math.random() - .5) * 48}px`);
    const arms = Array.from({ length: 6 }, (_, arm) =>
      `<path transform="rotate(${arm * 60})" d="${branches[i % branches.length]}"/>`,
    );
    flake.innerHTML = `<svg viewBox="-12 -12 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">${arms.join("")}</svg>`;
    decor.append(flake);
  }
  backdrop.append(decor);
}
