// Íconos de trazo (estilo Lucide), inline para no depender de paquetes externos.
const I = ({ d, size = 18, className = "", stroke = 1.8, children }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    {d ? <path d={d} /> : children}
  </svg>
);

export const IconArm = p => <I {...p}><path d="M4 21h8" /><path d="M8 21v-4" /><circle cx="8" cy="15" r="2" /><path d="M9.4 13.6 14 9" /><circle cx="15" cy="8" r="2" /><path d="M16.5 6.5 19 4" /><path d="m17 4 3 3" /></I>;
export const IconRoute = p => <I {...p}><circle cx="6" cy="19" r="2.5" /><circle cx="18" cy="5" r="2.5" /><path d="M8.5 19H16a3.5 3.5 0 0 0 0-7H8a3.5 3.5 0 0 1 0-7h7.5" /></I>;
export const IconSigma = p => <I {...p}><path d="M4 4h16v3" /><path d="M4 20h16v-3" /><path d="m4 4 8 8-8 8" /></I>;
export const IconCamera = p => <I {...p}><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z" /><circle cx="12" cy="13" r="3.5" /></I>;
export const IconMotor = p => <I {...p}><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="2.5" /><path d="M12 3.5v4M12 16.5v4M3.5 12h4M16.5 12h4" /></I>;
export const IconGamepad = p => <I {...p}><path d="M6 11h4M8 9v4" /><path d="M15 12h.01M18 10h.01" /><path d="M17.3 5H6.7a4 4 0 0 0-3.98 3.6l-.7 6.9A2.9 2.9 0 0 0 7 17.6l2-2.6h6l2 2.6a2.9 2.9 0 0 0 4.98-2.1l-.7-6.9A4 4 0 0 0 17.3 5z" /></I>;
export const IconPlug = p => <I {...p}><path d="M12 22v-5" /><path d="M9 8V2M15 8V2" /><path d="M18 8v5a6 6 0 0 1-12 0V8z" /></I>;
export const IconUsb = p => <I {...p}><circle cx="10" cy="7" r="1" /><circle cx="4" cy="20" r="1" /><path d="M4.7 19.3 19 5M21 3l-3 1 2 2z" /><path d="M9.26 7.68 5 12l2 5M10 14l5 2 3.5-3.5M18 12l1-1 1 1-1 1z" /></I>;
export const IconWifi = p => <I {...p}><path d="M12 20h.01M2 8.82a15 15 0 0 1 20 0M5 12.86a10 10 0 0 1 14 0M8.5 16.43a5 5 0 0 1 7 0" /></I>;
export const IconRefresh = p => <I {...p} d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16M16 16h5v5" />;
export const IconHome = p => <I {...p} d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />;
export const IconPlay = p => <I {...p} d="M7 4v16l13-8z" />;
export const IconPause = p => <I {...p}><path d="M8 5v14M16 5v14" /></I>;
export const IconTrash = p => <I {...p} d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" />;
export const IconZoomIn = p => <I {...p}><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3M11 8v6M8 11h6" /></I>;
export const IconZoomOut = p => <I {...p}><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3M8 11h6" /></I>;
export const IconCube = p => <I {...p}><path d="m21 16-9 5-9-5V8l9-5 9 5z" /><path d="m3.3 7 8.7 5 8.7-5M12 22V12" /></I>;
export const IconTarget = p => <I {...p}><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1" /></I>;
export const IconCrosshair = p => <I {...p}><circle cx="12" cy="12" r="9" /><path d="M22 12h-4M6 12H2M12 6V2M12 22v-4" /></I>;
export const IconGrip = p => <I {...p}><path d="M7 3v6a5 5 0 0 0 10 0V3" /><path d="M12 14v7" /></I>;
export const IconSend = p => <I {...p} d="m22 2-7 20-4-9-9-4zM22 2 11 13" />;
export const IconPower = p => <I {...p}><path d="M12 2v10" /><path d="M18.4 6.6a9 9 0 1 1-12.77.04" /></I>;
export const IconBolt = p => <I {...p} d="M13 2 3 14h9l-1 8 10-12h-9z" />;
export const IconX = p => <I {...p} d="M18 6 6 18M6 6l12 12" />;
export const IconCheck = p => <I {...p} d="M20 6 9 17l-5-5" />;
export const IconAlert = p => <I {...p}><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /><path d="M12 9v4M12 17h.01" /></I>;
export const IconInfo = p => <I {...p}><circle cx="12" cy="12" r="9" /><path d="M12 16v-4M12 8h.01" /></I>;
export const IconDownload = p => <I {...p} d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />;
export const IconSettings = p => <I {...p}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></I>;
export const IconFollow = p => <I {...p}><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /><circle cx="12" cy="12" r="6" /><circle cx="12" cy="12" r="2" fill="currentColor" /></I>;
export const IconScan = p => <I {...p}><path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" /><rect x="8" y="8" width="8" height="8" rx="1" /></I>;
export const IconStop = p => <I {...p}><rect x="5" y="5" width="14" height="14" rx="2" /></I>;
export const IconKeyboard = p => <I {...p}><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M18 13h.01M8 15h8" /></I>;
export const IconWheel = p => <I {...p}><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="2.5" /><path d="M12 3v6.5M4.2 16.5l5.6-3.2M19.8 16.5l-5.6-3.2" /></I>;
