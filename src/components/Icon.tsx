const paths = {
  auto: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2",
  day: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5",
  dusk: "M2 17h20M5 21h14M6 17a6 6 0 1 1 12 0M12 4v4m-2-2 2 2 2-2M3 9l2 2m14 0 2-2",
  night: "M20.5 15.2A9 9 0 0 1 8.8 3.5a9 9 0 1 0 11.7 11.7ZM17 3v5m-2.5-2.5h5",
  memory: "M12 6C8.5 3.6 5.5 3.8 2 4.8v14c3.5-1 6.5-1.2 10 1.2 3.5-2.4 6.5-2.2 10-1.2v-14C18.5 3.8 15.5 3.6 12 6v14M18 4v6l-1.5-1L15 10V5",
  sliders: "M4 6h3m4 0h9M4 12h10m4 0h2M4 18h5m4 0h7M11 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M18 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M13 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  settings: "M10 2h4l.7 2.6 2 .9 2.4-1.1 2.1 3.5-1.9 2 .1 2.4 2 2-2 3.6-2.6-.7-2 1.2-.7 3.1H10l-.8-3-2-1.2-2.6.6-2-3.6 2-2V10l-1.9-2L5 4.4l2.5 1.1 1.9-.9ZM15.4 11.8a3.4 3.4 0 1 1-6.8 0 3.4 3.4 0 1 1 6.8 0",
  model: "m12 2 10 6-10 6L2 8zM2 12l10 6 10-6M2 16l10 6 10-6",
  pat: "M6 12V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-6a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v6c0 10-11 9-13 4l-2.6-5a1.6 1.6 0 0 1 2.6-1.6l2.6 2.7M20 2v4m-2-2h4",
  pinch: "M5 10a7.5 7.5 0 0 1 14 0M5 16c2 7 12 7 14 0M9 11v2m6-2v2m-4 3h2M2 11l3 2-3 2m20-4-3 2 3 2",
  shoulder: "M4 20v-2.5a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4V20M15 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M17.5 11l2-3M20 13l2.5-1",
  send: "m3 4 19 8-19 8 3-8-3-8ZM6 12h9",
  history: "M3 4v5h5M3.5 8.5a9 9 0 1 1-.2 6M12 7v5l3 2",
  sound: "M3 9h4l5-4v14l-5-4H3zM16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12",
  mute: "M3 9h4l5-4v14l-5-4H3zM16 10l5 5m0-5-5 5",
  captions: "M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2ZM6 11h4m4 0h4M6 15h2m4 0h6",
  stop: "M6 6h12v12H6z",
  close: "m6 6 12 12M6 18 18 6",
};

export function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

export function Sunflower() {
  return (
    <svg className="sunflower" viewBox="-24 -24 48 48" aria-hidden="true">
      {Array.from({ length: 12 }, (_, i) =>
        <path key={i} transform={`rotate(${i * 30})`} d="M0 -6 Q-8 -12 0 -22 Q8 -12 0 -6" fill={i % 2 ? "#edac62" : "#ffda98"} />)}
      <circle r="5" fill="#fccc86" />
    </svg>
  );
}
