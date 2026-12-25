const icons = {
  bell: "M5 10a7 7 0 0 1 14 0v4l2 4H3l2-4Zm5 11h4M12 3V1",
  mic: "M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 11v1a7 7 0 0 0 14 0v-1M12 19v3m-3 0h6",
  speaker: "M3 9h4l6-5v16l-6-5H3ZM16 9q3 3 0 6M19 6q6 6 0 12",
  stop: "M5 5h14v14H5z",
  install: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",
  sun: "M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0Z",
  moon: "M20.6 14.1A9 9 0 0 1 9.9 3.4 9 9 0 1 0 20.6 14.1Z",
  arrow: "M4 12h16m-7-7 7 7-7 7",
  down: "m6 9 6 6 6-6",
  close: "m5 5 14 14M5 19 19 5",
  target:
    "M20.8 10A9 9 0 1 1 14 3.2M16.9 11a5 5 0 1 1-4-4M12 12l6-6m-1 1V4l3-2v3h3l-3 3h-4",
  chart: "M4 20v-7h3v7Zm7 0V4h3v16Zm7 0V9h3v11Z",
  cup: "M6 3h12v5c0 6-3 8-6 8s-6-2-6-8zM6 5H2q0 7 5 7M18 5h4q0 7-5 7m-3 4v3l4 2H6l4-2v-3",
  bat: "m3 17 11-11 4 4-11 11-4-4Zm13-9 6-6m-6 16a2 2 0 1 1 4 0 2 2 0 1 1-4 0Z",
  chat: "M21 11a9 9 0 0 1-12 8.5L3 21l1.5-5A9 9 0 1 1 21 11ZM8 10h8M8 14h4",
  ai: "M11 3q1 8 9 9-8 1-9 9-1-8-9-9 8-1 9-9Zm8-2v6m-3-3h6",
  radio:
    "M8 7a6.4 6.4 0 0 0 0 10M16 7a6.4 6.4 0 0 1 0 10M5 4a10.7 10.7 0 0 0 0 16M19 4a10.7 10.7 0 0 1 0 16M10 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0Z",
  menu: "M3 6h18M3 12h18M3 18h18",
  system: "M2 4h20v13H2ZM12 17v4m-5 0h10",
  eye: "M2 12Q12-4 22 12 12 28 2 12Zm7 0a3 3 0 1 1 6 0 3 3 0 1 1-6 0Z",
  hide: "M3 3l18 18M10 5q7-1 12 7l-3 4M6 7l-4 5q6 10 15 6",
};
export function Icon({
  name,
  size = 20,
}: {
  name: keyof typeof icons;
  size?: number;
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icons[name]} />
    </svg>
  );
}
export function Flag({ id }: { id: string }) {
  return (
    <svg className="flag" viewBox="0 0 36 24" role="img" aria-label={id}>
      {id === "IND" ? (
        <>
          <path fill="#fff" d="M0 0h36v24H0z" />
          <path fill="#ff963f" d="M0 0h36v8H0z" />
          <path fill="#199848" d="M0 16h36v8H0z" />
          <g stroke="#183990" strokeWidth=".55">
            <circle cx="18" cy="12" r="3.45" fill="none" />
            {Array.from({ length: 12 }, (_, i) => (
              <path
                key={i}
                d="M18 8.65v6.7"
                strokeWidth=".23"
                transform={"rotate(" + i * 15 + " 18 12)"}
              />
            ))}
          </g>
        </>
      ) : (
        <>
          <path fill="#163a9b" d="M0 0h36v24H0z" />
          <path stroke="white" strokeWidth="2" d="M0 0l17 11M0 11 17 0" />
          <path stroke="white" strokeWidth="4" d="M8.5 0v11M0 5.5h17" />
          <path stroke="#f02d52" strokeWidth="2" d="M8.5 0v11M0 5.5h17" />
          {[
            [8, 17, 1.3],
            [26, 4, 0.7],
            [21, 10, 0.7],
            [28, 12, 0.43],
            [32, 8, 0.7],
            [26, 19, 0.7],
          ].map(([x, y, r], i) => (
            <path
              key={i}
              fill="white"
              transform={"translate(" + x + " " + y + ") scale(" + r + ")"}
              d="m0-3 .7 1.8 2-.7-1 2 1.3 1.4H1L1 3 0 1.8-1.5 3l.3-2h-2l1.5-1.2-.9-2 1.9.7Z"
            />
          ))}
        </>
      )}
    </svg>
  );
}
export function Shirt({ id }: { id: string }) {
  const india = id.startsWith("IND");
  return (
    <svg aria-hidden="true" className="shirt" viewBox="0 0 36 34">
      <path
        fill={india ? "#2471e4" : "#f7bd32"}
        d="M11 2h14l6 3 5 9-6 3-3-4v18H9V13l-3 4-6-3 5-9z"
      />
      <path
        fill={india ? "#ffac41" : "#00634e"}
        d="M5 5l6-3h14l6 3 2 4-9-4-6 3-6-3-9 4z"
      />
      <path fill="#0b204c" d="M13 2h10q-5 7-10 0" />
      <text
        x="18"
        y="23"
        fontSize="13"
        fontWeight="800"
        textAnchor="middle"
        fill={india ? "white" : "#17372f"}
      >
        {id.split("-")[1]}
      </text>
    </svg>
  );
}
