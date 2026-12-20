// FangCode · 内联 SVG 图标（Lucide 线性风格，20×20，stroke-width 1.5，currentColor）
import React from 'react';
import { useApp } from '../core/store';

type P = Record<string, string[]>;

// 路径数据参考 Lucide（ISC 许可）的线性几何，全部内联，禁用 emoji 与图标字体
const ICONS: P = {
  chat: ['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z'],
  model: ['M12 2l2.4 5.6L20 9l-4 4 1 6-5-3-5 3 1-6-4-4 5.6-1.4z'],
  skills: ['M19.4 13.5l1.4 1.4a1 1 0 0 1 0 1.4l-3 3a1 1 0 0 1-1.4 0l-1.4-1.4', 'M14 6l4 4-8 8H6v-4z', 'M9 3l1 3 3 1-3 1-1 3-1-3-3-1 3-1z'],
  agents: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M22 21v-2a4 4 0 0 0-3-3.87', 'M16 3.13a4 4 0 0 1 0 7.75'],
  heatmap: ['M3 3h7v7H3z', 'M14 3h7v7h-7z', 'M14 14h7v7h-7z', 'M3 14h7v7H3z'],
  settings: ['M4 6h10', 'M18 6h2', 'M4 12h2', 'M10 12h10', 'M4 18h10', 'M18 18h2', 'M14 4v4', 'M8 10v4', 'M14 16v4'],
  glossary: ['M2 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H2z', 'M22 4h-7a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h8z'],
  assets: ['M3 5h18v14H3z', 'M3 16l5-5 4 4 3-3 6 6', 'M15 9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z'],
  plus: ['M12 5v14', 'M5 12h14'],
  send: ['M12 19V5', 'M5 12l7-7 7 7'],
  stop: ['M6 6h12v12H6z'],
  'chevron-right': ['M9 6l6 6-6 6'],
  'chevron-down': ['M6 9l6 6 6-6'],
  x: ['M6 6l12 12', 'M18 6L6 18'],
  check: ['M5 12l5 5L20 7'],
  copy: ['M9 9h10v10H9z', 'M5 15H4V4h11v1'],
  edit: ['M4 20h4l10.5-10.5-4-4L4 16z', 'M13.5 6.5l4 4'],
  pin: ['M12 17v5', 'M9 3h6l-1 6 3 3H7l3-3z'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13'],
  play: ['M7 4l13 8-13 8z'],
  pause: ['M7 4h3v16H7z', 'M14 4h3v16h-3z'],
  refresh: ['M3 12a9 9 0 0 1 15-6l3 3', 'M21 3v6h-6', 'M21 12a9 9 0 0 1-15 6l-3-3', 'M3 21v-6h6'],
  command: ['M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3z'],
  search: ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M21 21l-4-4'],
  eye: ['M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
  'eye-off': ['M3 3l18 18', 'M10 5.2A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 4', 'M6.5 7.5A17 17 0 0 0 2 12s4 7 10 7a9 9 0 0 0 4.2-1'],
  mic: ['M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z', 'M5 11a7 7 0 0 0 14 0', 'M12 18v3'],
  paperclip: ['M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L14 7'],
  file: ['M6 3h8l4 4v14H6z', 'M14 3v4h4'],
  'file-text': ['M6 3h8l4 4v14H6z', 'M14 3v4h4', 'M9 12h6', 'M9 16h6'],
  code: ['M8 8l-4 4 4 4', 'M16 8l4 4-4 4', 'M14 5l-4 14'],
  image: ['M3 5h18v14H3z', 'M3 16l5-5 4 4 3-3 6 6'],
  terminal: ['M4 5h16v14H4z', 'M8 10l3 2-3 2', 'M13 14h4'],
  globe: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M3 12h18', 'M12 3a14 14 0 0 1 0 18', 'M12 3a14 14 0 0 0 0 18'],
  shield: ['M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z'],
  zap: ['M13 2L4 14h7l-1 8 9-12h-7z'],
  clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5l3 2'],
  list: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3 6h.01', 'M3 12h.01', 'M3 18h.01'],
  layers: ['M12 3l9 5-9 5-9-5z', 'M3 13l9 5 9-5', 'M3 17l9 5 9-5'],
  alert: ['M12 3l10 18H2z', 'M12 10v4', 'M12 17h.01'],
  info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 11v5', 'M12 8h.01'],
  box: ['M12 3l9 5v8l-9 5-9-5V8z', 'M3 8l9 5 9-5', 'M12 13v8'],
  'panel-left': ['M3 4h18v16H3z', 'M9 4v16'],
  'panel-right': ['M3 4h18v16H3z', 'M15 4v16'],
  sparkles: ['M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8z', 'M19 15l.8 1.8L21.5 18l-1.7.8L19 20.5l-.8-1.7L16.5 18l1.7-1.2z'],
  sun: ['M12 4V2', 'M12 22v-2', 'M4 12H2', 'M22 12h-2', 'M5.6 5.6L4.2 4.2', 'M19.8 19.8l-1.4-1.4', 'M18.4 5.6l1.4-1.4', 'M4.2 19.8l1.4-1.4', 'M12 8a4 4 0 100 8 4 4 0 000-8z'],
  moon: ['M20 14.5A8.5 8.5 0 019.5 4 7 7 0 1020 14.5z'],
  folder: ['M3 6h6l2 2h10v11H3z'],
  monitor: ['M3 4h18v12H3z', 'M8 20h8', 'M12 16v4'],
  'folder-open': ['M3 6h6l2 2h10v2H5l-2 9z', 'M3 19l2-9h17l-2 9z'],
  database: ['M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z', 'M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6', 'M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6'],
  activity: ['M3 12h4l3-8 4 16 3-8h4'],
  lock: ['M5 11h14v10H5z', 'M8 11V7a4 4 0 0 1 8 0v4'],
  unlock: ['M5 11h14v10H5z', 'M8 11V7a4 4 0 0 1 7.5-2'],
  download: ['M12 3v12', 'M7 11l5 5 5-5', 'M4 21h16'],
  upload: ['M12 21V9', 'M7 13l5-5 5 5', 'M4 3h16'],
  'rotate-ccw': ['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5'],
  undo: ['M9 14L4 9l5-5', 'M4 9h11a5 5 0 0 1 0 10h-3'],
  brain: ['M9 4a3 3 0 0 0-3 3 3 3 0 0 0-1 5 3 3 0 0 0 2 4 3 3 0 0 0 5 1V6a2 2 0 0 0-3-2z', 'M15 4a3 3 0 0 1 3 3 3 3 0 0 1 1 5 3 3 0 0 1-2 4 3 3 0 0 1-5 1V6a2 2 0 0 1 3-2z'],
  'git-branch': ['M6 3v12', 'M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M18 9a9 9 0 0 1-9 9'],
  'more-horizontal': ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
  'arrow-right': ['M5 12h14', 'M13 6l6 6-6 6'],
  'arrow-up-right': ['M7 17L17 7', 'M8 7h9v9'],
  filter: ['M3 5h18l-7 8v6l-4 2v-8z'],
  columns: ['M3 4h18v16H3z', 'M12 4v16'],
  maximize: ['M4 9V4h5', 'M20 9V4h-5', 'M4 15v5h5', 'M20 15v5h-5'],
  minimize: ['M9 4v5H4', 'M15 4v5h5', 'M9 20v-5H4', 'M15 20v-5h5'],
  'check-circle': ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M8 12l3 3 5-6'],
  'x-circle': ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M9 9l6 6', 'M15 9l-6 6'],
  'alert-circle': ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 8v5', 'M12 16h.01'],
  palette: ['M12 3a9 9 0 0 0 0 18c1.5 0 2-1 2-2s-1-1.5-1-2.5S14 15 15 15h3a3 3 0 0 0 3-3c0-5-4-9-9-9z', 'M7.5 11h.01', 'M10 7h.01', 'M15 7h.01'],
  layout: ['M3 4h18v16H3z', 'M3 9h18', 'M9 9v11'],
  type: ['M4 6V4h16v2', 'M12 4v16', 'M9 20h6'],
  terminal2: ['M4 4h16v16H4z', 'M7 9l3 3-3 3', 'M13 15h4'],
  menu: ['M4 6h16', 'M4 12h16', 'M4 18h16'],
  'circle-dot': ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'],
  wifi: ['M2 8.8a15 15 0 0 1 20 0', 'M5 12.5a10 10 0 0 1 14 0', 'M8.5 16a5 5 0 0 1 7 0', 'M12 20h.01'],
  cpu: ['M6 6h12v12H6z', 'M9 9h6v6H9z', 'M9 2v4', 'M15 2v4', 'M9 18v4', 'M15 18v4', 'M2 9h4', 'M2 15h4', 'M18 9h4', 'M18 15h4'],
  package: ['M12 3l8 4.5v9L12 21l-8-4.5v-9z', 'M12 12l8-4.5', 'M12 12L4 7.5', 'M12 12v9'],
  link: ['M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2', 'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2'],
  external: ['M14 4h6v6', 'M20 4l-9 9', 'M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5'],
  minus: ['M5 12h14'],
  grip: ['M9 5h.01', 'M15 5h.01', 'M9 12h.01', 'M15 12h.01', 'M9 19h.01', 'M15 19h.01'],
  'file-plus': ['M6 3h8l4 4v14H6z', 'M14 3v4h4', 'M12 11v6', 'M9 14h6'],
  layers2: ['M12 3l9 5-9 5-9-5z', 'M3 13l9 5 9-5'],
  wrench: ['M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z'],
  flask: ['M10 2v7.5a2 2 0 0 1-.2.9L4.7 20.6a1 1 0 0 0 .9 1.4h12.8a1 1 0 0 0 .9-1.4l-5.1-10.2a2 2 0 0 1-.2-.9V2', 'M8.5 2h7', 'M7 16h10'],
  film: ['M4 5h16v14H4z', 'M8 5v14', 'M16 5v14', 'M4 9h4', 'M4 15h4', 'M16 9h4', 'M16 15h4'],
  music: ['M9 18V5l12-2v13', 'M9 9l12-2', 'M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M18 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
  briefcase: ['M3 7h18v13H3z', 'M8 7V4h8v3', 'M3 12h18'],
  rocket: ['M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z', 'M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z', 'M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0', 'M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5'],
  gamepad: ['M6 12h4', 'M8 10v4', 'M15 13h.01', 'M18 11h.01', 'M17.32 5H6.68a4 4 0 0 0-3.98 3.59c-.1.87-.28 2.87-.61 5.25a3 3 0 0 0 5.15 2.4L9 14h6l1.76 2.24a3 3 0 0 0 5.15-2.4c-.33-2.38-.5-4.38-.61-5.25A4 4 0 0 0 17.32 5z'],
  chart: ['M4 20V10', 'M10 20V4', 'M16 20v-7', 'M2 20h20'],
  pen: ['M12 20h9', 'M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z'],
  'at-sign': ['M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8'],
  slash: ['M16 4L8 20'],
  smartphone: ['M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z', 'M12 18h.01'],
};

export const ICON_NAMES = Object.keys(ICONS);

export function Icon({ name, size = 20, sw = 1.5, className, style }: { name: string; size?: number; sw?: number; className?: string; style?: React.CSSProperties }) {
  const override = useApp((s) => s.iconOverrides[name]);
  if (override) {
    return <span data-icon-name={name} className={className} style={{ display: 'inline-flex', width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: override }} />;
  }
  const paths = ICONS[name] ?? ICONS['circle-dot'];
  return (
    <svg data-icon-name={name} className={className} style={style} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths.map((d, i) => <path key={i} d={d} />)}
    </svg>
  );
}

/** 应用图标：折纸纸飞机 —— 上翼 + 燕尾龙骨两折面，折痕靠 1.2px 留缝自然分开，无碎块无描边 */
export function AppLogo({ size = 56, animated = false }: { size?: number; animated?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0.75 -1.5 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-label="FangCode" className={animated ? 'logo-anim' : undefined}>
      {/* 上翼 */}
      <path d="M58.9 7.1 6.2 26.5c-.62.23-.6 1.1.03 1.3l20.2 6.3L58.9 7.1Z" fill="var(--signal, #4a98f0)" />
      {/* 上翼内侧折光：贴着折痕的一条极细高光 */}
      <path d="M57.9 9.4 27.9 33.6" stroke="#ffffff" strokeOpacity="0.28" strokeWidth="1" strokeLinecap="round" />
      {/* 下翼龙骨（同色 + 压暗一层，跟随主题色） */}
      <path d="M59.3 8.5 27.4 35.2l4.6 18.3c.18.66 1.1.7 1.33.05L59.3 8.5Z" fill="var(--signal, #4a98f0)" />
      <path d="M59.3 8.5 27.4 35.2l4.6 18.3c.18.66 1.1.7 1.33.05L59.3 8.5Z" fill="#0d2033" fillOpacity="0.22" />
    </svg>
  );
}