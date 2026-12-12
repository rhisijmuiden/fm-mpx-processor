const P = {
  dashboard: <path d="M3 12h4l3-8 4 16 3-8h4" />,
  input: <><path d="M4 12a8 8 0 0 1 16 0M7.5 12a4.5 4.5 0 0 1 9 0" /><circle cx="12" cy="12" r="1.5" /><path d="M12 14v7" /></>,
  processing: <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />,
  stereo: <><circle cx="8" cy="12" r="5" /><circle cx="16" cy="12" r="5" /></>,
  rds: <><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M7 10h4M7 14h10" /></>,
  outputs: <><path d="M12 3v10M8 9l4 4 4-4" /><path d="M5 15v4h14v-4" /></>,
  activity: <><path d="M4 6h16M4 12h10M4 18h13" /></>,
  account: <><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5v.5" /></>,
  logout: <><path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10" /></>,
  micrompx: <path d="M4 12h3l2-6 3 12 2-6h6" />,
  soundcard: <><rect x="3" y="7" width="18" height="10" rx="2" /><path d="M7 17v3M17 17v3" /></>,
  sdr: <path d="M12 20v-8M8 8a6 6 0 0 1 8 0M5 5a10 10 0 0 1 14 0" />,
  aes67: <><rect x="3" y="4" width="18" height="6" rx="1.5" /><path d="M7 7h.01M12 10v4M5 18h14M8 14h8v4H8z" /></>,
  stream: <><circle cx="12" cy="12" r="3" /><path d="M6 6a8 8 0 0 0 0 12M18 6a8 8 0 0 1 0 12" /></>,
};

export type IconName = keyof typeof P;

export function Icon({ name, size }: { name: IconName; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {P[name]}
    </svg>
  );
}

export function Logo({ size = 40 }: { size?: number }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true">
      <defs><linearGradient id="pg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#5CE1FF" /><stop offset="1" stopColor="#9D7BFF" /></linearGradient></defs>
      <rect x="2" y="2" width="60" height="60" rx="16" fill="#0B1222" stroke="url(#pg)" strokeWidth="2" />
      <path d="M10 32 C 15 18, 20 18, 25 32 S 35 46, 40 32 S 50 18, 54 32" fill="none" stroke="url(#pg)" strokeWidth="3.2" strokeLinecap="round" />
      <line x1="32" y1="12" x2="32" y2="52" stroke="#5CE1FF" strokeWidth="2" strokeLinecap="round" opacity=".55" />
      <circle cx="32" cy="12" r="3" fill="#5CE1FF" />
    </svg>
  );
}
