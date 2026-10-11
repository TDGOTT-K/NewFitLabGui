// Frozen public cockpit toolbar artwork; geometry only, no battle behavior.
export const viewIcons = {
  tactical: '<ellipse cx="16" cy="22" rx="12" ry="5"/><ellipse cx="16" cy="22" rx="7" ry="3"/><path d="M16 22 26 5v19M16 22 8 15"/>',
  top: '<circle cx="16" cy="16" r="10"/><path d="M16 2v7m0 14v7M2 16h7m14 0h7"/><circle cx="16" cy="16" r="2" fill="currentColor"/>',
  grid: '<path d="m9 5-5 22h24L23 5M16 5v22M7 12h18M5 19h22"/><path d="M8 4h3v3H8zm7 0h3v3h-3zm7 0h3v3h-3z" fill="currentColor"/>',
  script: '<path d="m11 9-7 7 7 7m10-14 7 7-7 7M18 6l-4 20"/>',
} as const
