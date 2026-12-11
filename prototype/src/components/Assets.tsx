// Approved pictures. An article names one by id, and this file is the only place a picture can
// come from: an article never carries an image address. Every picture here is DRAWN for the
// prototype, in ink on white, as a stand-in for a real screenshot. None shows a real screen.
import type { ReactNode } from 'react';

const INK = '#121411';
const RULE = '#ded8d1';
const PAPER = '#fef1e8';
const SOFT = '#625f59';

const bar = (x: number, y: number, w: number, h = 6, fill = RULE) => <rect x={x} y={y} width={w} height={h} rx={h / 2} fill={fill} />;
const pill = (x: number, y: number, w: number, label: string, solid = false) => (
  <g>
    <rect x={x} y={y} width={w} height={18} rx={9} fill={solid ? INK : '#fff'} stroke={INK} strokeWidth="1.5" />
    <text x={x + w / 2} y={y + 12.5} textAnchor="middle" fontSize="8" fontWeight="700" fill={solid ? '#fff' : INK}>
      {label}
    </text>
  </g>
);
const word = (x: number, y: number, label: string, size = 8, weight = 400, fill = INK) => (
  <text x={x} y={y} fontSize={size} fontWeight={weight} fill={fill}>
    {label}
  </text>
);
const mid = (x: number, y: number, label: string, size = 8, weight = 400, fill = INK) => (
  <text x={x} y={y} fontSize={size} fontWeight={weight} fill={fill} textAnchor="middle">
    {label}
  </text>
);
const chrome = (title: string) => (
  <g>
    <rect width="320" height="200" fill="#fff" />
    <rect width="320" height="22" fill={INK} />
    {word(10, 14.5, title, 8, 700, '#fff')}
  </g>
);

const DRAWINGS: Record<string, ReactNode> = {
  'rock-team-roster': (
    <>
      {chrome('Teams  ›  Sample Check-in Team')}
      {word(14, 44, 'Members', 11, 700)}
      {pill(236, 31, 70, 'Add member', true)}
      <line x1="14" y1="58" x2="306" y2="58" stroke={INK} strokeWidth="1.5" />
      {['Sample Person A', 'Sample Person B', 'Sample Person C', 'Sample Person D'].map((n, i) => (
        <g key={n}>
          <circle cx="24" cy={78 + i * 30} r="8" fill={PAPER} stroke={INK} strokeWidth="1.2" />
          {word(40, 81 + i * 30, n, 8.5, 700)}
          {word(196, 81 + i * 30, ['Greeter', 'Check-in', 'Check-in', 'Runner'][i]!, 8.5, 400, SOFT)}
          <line x1="14" y1={93 + i * 30} x2="306" y2={93 + i * 30} stroke={RULE} />
        </g>
      ))}
    </>
  ),
  'rock-schedule': (
    <>
      {chrome('Schedule  ›  Sample Check-in Team')}
      {['Dec 13', 'Dec 20', 'Dec 27', 'Jan 3'].map((d, i) => word(132 + i * 46, 44, d, 8, 700))}
      <line x1="14" y1="52" x2="306" y2="52" stroke={INK} strokeWidth="1.5" />
      {['Sample Person A', 'Sample Person B', 'Sample Person C', 'Sample Person D'].map((n, r) => (
        <g key={n}>
          {word(14, 74 + r * 32, n, 8.5, 700)}
          {[0, 1, 2, 3].map((c) => {
            const state = (r * 3 + c * 2) % 5;
            const label = state === 0 ? 'Declined' : state === 3 ? 'Not asked' : 'Accepted';
            return (
              <g key={c}>
                <rect x={128 + c * 46} y={62 + r * 32} width="40" height="18" rx="4" fill={label === 'Accepted' ? PAPER : '#fff'} stroke={label === 'Not asked' ? RULE : INK} strokeWidth="1" strokeDasharray={label === 'Not asked' ? '3 2' : undefined} />
                {mid(148 + c * 46, 74 + r * 32, label, 6.5, label === 'Accepted' ? 700 : 400, label === 'Not asked' ? SOFT : INK)}
              </g>
            );
          })}
          <line x1="14" y1={88 + r * 32} x2="306" y2={88 + r * 32} stroke={RULE} />
        </g>
      ))}
    </>
  ),
  'checkin-station': (
    <>
      <rect width="320" height="200" fill={INK} />
      <rect x="20" y="14" width="280" height="172" rx="8" fill="#fff" />
      {mid(160, 46, 'Welcome', 16, 700)}
      {mid(160, 62, 'Search by name or phone number', 8, 400, SOFT)}
      <rect x="60" y="74" width="200" height="26" rx="13" fill="#fff" stroke={INK} strokeWidth="1.5" />
      {bar(74, 84, 90)}
      <rect x="110" y="112" width="100" height="24" rx="12" fill={INK} />
      {mid(160, 127.5, 'Search', 9, 700, '#fff')}
      <line x1="40" y1="150" x2="280" y2="150" stroke={RULE} />
      {mid(160, 166, 'On duty: Sample Check-in Team', 8, 400, SOFT)}
    </>
  ),
  'printer-back': (
    <>
      <rect width="320" height="200" fill={PAPER} />
      <rect x="40" y="40" width="240" height="120" rx="14" fill="#fff" stroke={INK} strokeWidth="2" />
      <rect x="40" y="40" width="240" height="26" rx="14" fill={INK} />
      {mid(160, 57, 'LABEL PRINTER, BACK', 8, 700, '#fff')}
      <rect x="58" y="96" width="26" height="34" rx="4" fill="#fff" stroke={INK} strokeWidth="1.5" />
      <line x1="71" y1="102" x2="71" y2="112" stroke={INK} strokeWidth="2" />
      {mid(71, 146, 'Power', 7.5)}
      <circle cx="160" cy="113" r="10" fill="#fff" stroke={INK} strokeWidth="1.5" />
      <circle cx="160" cy="113" r="4" fill={INK} />
      {mid(160, 146, 'Reset', 7.5)}
      <rect x="232" y="100" width="34" height="26" rx="3" fill="#fff" stroke={INK} strokeWidth="1.5" />
      <rect x="240" y="106" width="18" height="10" fill={RULE} />
      <circle cx="262" cy="94" r="3" fill={INK} />
      {mid(249, 146, 'Network', 7.5)}
    </>
  ),
  'basecamp-todo': (
    <>
      {chrome('SYNTHETIC REQUEST PIPELINE  ›  For Triage')}
      <rect x="14" y="36" width="14" height="14" rx="3" fill="#fff" stroke={INK} strokeWidth="1.5" />
      {word(36, 47, 'Sign-up form for volunteer orientation night', 9.5, 700)}
      {word(36, 62, 'Assigned to Tech  ·  Added by Sam Sample', 7.5, 400, SOFT)}
      <line x1="14" y1="74" x2="306" y2="74" stroke={INK} strokeWidth="1.5" />
      {bar(14, 86, 250)}
      {bar(14, 100, 220)}
      {bar(14, 114, 180)}
      <line x1="14" y1="130" x2="306" y2="130" stroke={RULE} />
      <circle cx="24" cy="148" r="8" fill={PAPER} stroke={INK} strokeWidth="1.2" />
      {word(40, 146, 'Tech', 8, 700)}
      {bar(40, 153, 200)}
      <circle cx="24" cy="176" r="8" fill={PAPER} stroke={INK} strokeWidth="1.2" />
      {word(40, 174, 'Sam Sample', 8, 700)}
      {bar(40, 181, 150)}
    </>
  ),
  'email-test-send': (
    <>
      <rect width="320" height="200" fill={PAPER} />
      <rect x="98" y="6" width="124" height="188" rx="12" fill="#fff" stroke={INK} strokeWidth="2" />
      <rect x="106" y="18" width="108" height="14" rx="3" fill={INK} />
      {mid(160, 28, 'TEST SEND', 7, 700, '#fff')}
      {word(112, 46, 'Thank you for serving', 7.5, 700)}
      <line x1="106" y1="52" x2="214" y2="52" stroke={RULE} />
      {word(112, 68, 'Hey, Sam!', 9, 700)}
      {bar(112, 78, 92, 5)}
      {bar(112, 88, 96, 5)}
      {bar(112, 98, 70, 5)}
      {bar(112, 114, 90, 5)}
      {bar(112, 124, 60, 5)}
      <rect x="120" y="144" width="80" height="20" rx="10" fill={INK} />
      {mid(160, 157, 'See the photos', 7.5, 700, '#fff')}
      {mid(160, 182, 'Much love, the Sample Team', 6.5, 400, SOFT)}
    </>
  ),
  'idk-request': (
    <>
      <rect width="320" height="200" fill="#fff" />
      {word(14, 22, 'Form request', 11, 700)}
      {pill(232, 9, 74, 'Needs 1 answer')}
      <line x1="14" y1="34" x2="306" y2="34" stroke={INK} strokeWidth="1.5" />
      {['Request title', 'Requester and team', 'Who fills it in', 'Needed by', 'QA’d by your head?'].map((l, i) => (
        <g key={l}>
          {word(14, 52 + i * 26, l, 7.5, 400, SOFT)}
          {i < 4 ? bar(120, 46 + i * 26, [150, 120, 60, 80][i]!, 7, INK) : <rect x="120" y={42 + i * 26} width="120" height="14" rx="3" fill="#fff" stroke={INK} strokeDasharray="3 2" />}
          <line x1="14" y1={60 + i * 26} x2="306" y2={60 + i * 26} stroke={RULE} />
        </g>
      ))}
      <rect x="160" y="166" width="146" height="24" rx="12" fill="#f45500" />
      {mid(233, 181.5, 'submit to Basecamp', 8.5, 700)}
    </>
  ),
};

export const hasDrawing = (asset: string) => asset in DRAWINGS;

/** One approved picture, by id. The description is on the figure around it, not here. */
export function Drawing({ asset }: { asset: string }) {
  return (
    <svg className="drawing" viewBox="0 0 320 200" role="presentation" aria-hidden="true" fontFamily="'Favor Sans', 'Helvetica Neue', Arial, sans-serif">
      {DRAWINGS[asset]}
    </svg>
  );
}
