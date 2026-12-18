export const C = {
  bg: '#16110E',
  card: '#231B16',
  card2: '#2E241D',
  ink: '#F7ECDF',
  mute: '#BCA896',
  line: '#3A2F26',
  hot: '#FF4F2E',
  red: '#E5243F',
  amber: '#C98A12',
  blue: '#3B82F6',
};

/** Pin colours people can pick. Stored as an index (0-7). */
export const PIN_COLORS = ['#FF4F2E', '#3B82F6', '#8B5CF6', '#10B981', '#C98A12', '#EC4899', '#0891B2', '#A16207'];

export const STATUSES = {
  ok: { label: 'All good', color: '#5B4A3D' },
  moving: { label: 'On the move', color: C.blue },
  meet: { label: 'Heading to meet-up', color: C.hot },
  low: { label: 'Low battery', color: C.amber },
  help: { label: 'Need help', color: C.red },
} as const;

export type Status = keyof typeof STATUSES;
export const STATUS_KEYS = Object.keys(STATUSES) as Status[];

export const pinColor = (i: number | null | undefined) => PIN_COLORS[Math.abs(i ?? 0) % PIN_COLORS.length];
