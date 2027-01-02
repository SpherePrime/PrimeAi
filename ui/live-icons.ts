const paths = {
  live: "M4 8V5a1 1 0 0 1 1-1h3m8 0h3a1 1 0 0 1 1 1v3m0 8v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3m-2-4h5l3-5 4 10 3-5h5",
  primary: "M4 4h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V6q0-2 2-2Zm8 14v3m-4 0h8",
  active: "M4 4h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V6q0-2 2-2ZM2 9h20M6 6.5h.2m3 0h.2",
  voice: "M3 9h4l5-4v14l-5-4H3ZM16 9a5 5 0 0 1 0 6m3-9a9 9 0 0 1 0 12",
  draw: "m4 15 12-12a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3L9 20l-7 2ZM14 5l5 5M4 15l5 5m5 1h7",
  actions: "M5 3 21 12l-7 2-3 7Z",
  arm: "m11 3 2.3 6.7L20 12l-6.7 2.3L11 21l-2.3-6.7L2 12l6.7-2.3ZM19 2v5m-2.5-2.5h5",
  shield: "M12 2 4 5v6q0 7 8 11 8-4 8-11V5Zm-4 9 3 3 5-5",
  retry: "M21 5v6h-6m6 0a9 9 0 1 0-1.6 6",
  warning: "M12 3a9 9 0 1 0 .1 0ZM12 8v5m0 3v.1",
  start: "M6 4q0-2 2-1l13 8q1.5 1 0 2L8 21q-2 1-2-1Z",
  stop: "M5 5h14v14H5Z",
  pause: "M8 5v14m8-14v14",
  allow: "M4 12l5 5L20 6",
  deny: "m6 6 12 12M6 18 18 6",
};

export function icon(name: keyof typeof paths) {
  return `<svg class="live-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
}
