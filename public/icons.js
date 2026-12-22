'use strict';
// The app's icons: one set, one line weight (Lucide, lucide.dev, ISC licence), the same as Serial Reader's.
// icon('pen') -> an <svg> in the text colour that screen readers skip; the button around it has the words.

const SHAPES = {
  home: [['path',{d:'M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8'}],['path',{d:'M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'}]],
  library: [['rect',{width:'8',height:'18',x:'3',y:'3',rx:'1'}],['path',{d:'M7 3v18'}],['path',{d:'M20.4 18.9c.2.5-.1 1.1-.6 1.3l-1.9.7c-.5.2-1.1-.1-1.3-.6L11.1 5.1c-.2-.5.1-1.1.6-1.3l1.9-.7c.5-.2 1.1.1 1.3.6Z'}]],
  user: [['path',{d:'M17.925 20.056a6 6 0 0 0-11.851.001'}],['circle',{cx:'12',cy:'11',r:'4'}],['circle',{cx:'12',cy:'12',r:'10'}]],
  search: [['path',{d:'m21 21-4.34-4.34'}],['circle',{cx:'11',cy:'11',r:'8'}]],
  sliders: [['path',{d:'M10 5H3'}],['path',{d:'M12 19H3'}],['path',{d:'M14 3v4'}],['path',{d:'M16 17v4'}],['path',{d:'M21 12h-9'}],['path',{d:'M21 19h-5'}],['path',{d:'M21 5h-7'}],['path',{d:'M8 10v4'}],['path',{d:'M8 12H3'}]],
  flame: [['path',{d:'M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4'}]],
  play: [['path',{d:'M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z'}]],
  note: [['path',{d:'M13 21h8'}],['path',{d:'m15 5 4 4'}],['path',{d:'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z'}]],
  list: [['path',{d:'M3 5h.01'}],['path',{d:'M3 12h.01'}],['path',{d:'M3 19h.01'}],['path',{d:'M8 5h13'}],['path',{d:'M8 12h13'}],['path',{d:'M8 19h13'}]],
  grid: [['rect',{width:'7',height:'7',x:'3',y:'3',rx:'1'}],['rect',{width:'7',height:'7',x:'14',y:'3',rx:'1'}],['rect',{width:'7',height:'7',x:'14',y:'14',rx:'1'}],['rect',{width:'7',height:'7',x:'3',y:'14',rx:'1'}]],
  expand: [['path',{d:'M8 3H5a2 2 0 0 0-2 2v3'}],['path',{d:'M21 8V5a2 2 0 0 0-2-2h-3'}],['path',{d:'M3 16v3a2 2 0 0 0 2 2h3'}],['path',{d:'M16 21h3a2 2 0 0 0 2-2v-3'}]],
  back: [['path',{d:'m12 19-7-7 7-7'}],['path',{d:'M19 12H5'}]],
  forward: [['path',{d:'M5 12h14'}],['path',{d:'m12 5 7 7-7 7'}]],
  left: [['path',{d:'m15 18-6-6 6-6'}]],
  right: [['path',{d:'m9 18 6-6-6-6'}]],
  down: [['path',{d:'m6 9 6 6 6-6'}]],
  check: [['path',{d:'M20 6 9 17l-5-5'}]],
  plus: [['path',{d:'M5 12h14'}],['path',{d:'M12 5v14'}]],
  minus: [['path',{d:'M5 12h14'}]],
  x: [['path',{d:'M18 6 6 18'}],['path',{d:'m6 6 12 12'}]],
  share: [['circle',{cx:'18',cy:'5',r:'3'}],['circle',{cx:'6',cy:'12',r:'3'}],['circle',{cx:'18',cy:'19',r:'3'}],['line',{x1:'8.59',x2:'15.42',y1:'13.51',y2:'17.49'}],['line',{x1:'15.41',x2:'8.59',y1:'6.51',y2:'10.49'}]],
  download: [['path',{d:'M12 15V3'}],['path',{d:'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4'}],['path',{d:'m7 10 5 5 5-5'}]],
  book: [['path',{d:'M12 5v16'}],['path',{d:'M20.001 19A2 2 0 0 0 22 17V5a2 2 0 0 0-1.999-2L16 3.002A5 5 0 0 0 12 5a5 5 0 0 0-4-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 1.999 2H8a5 5 0 0 1 4 2 5 5 0 0 1 4-2z'}]],
  ebook: [['path',{d:'M5 4a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2h-4.4'}],['path',{d:'M7 18h.01'}],['rect',{x:'3',y:'8',width:'8',height:'14',rx:'2'}]],
  more: [['circle',{cx:'12',cy:'12',r:'1'}],['circle',{cx:'19',cy:'12',r:'1'}],['circle',{cx:'5',cy:'12',r:'1'}]],
  lock: [['rect',{width:'18',height:'11',x:'3',y:'11',rx:'2',ry:'2'}],['path',{d:'M7 11V7a5 5 0 0 1 10 0v4'}]],
  external: [['path',{d:'M7 7h10v10'}],['path',{d:'M7 17 17 7'}]],
  moon: [['path',{d:'M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401'}]],
  bell: [['path',{d:'M10.268 21a2 2 0 0 0 3.464 0'}],['path',{d:'M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326'}]],
  save: [['path',{d:'M12 13v8'}],['path',{d:'M20 8v11a2 2 0 0 1-2 2h-2'}],['path',{d:'M4 8v11a2 2 0 0 0 2 2h2'}],['path',{d:'m9 16 3-3 3 3'}],['rect',{x:'2',y:'3',width:'20',height:'5',rx:'1'}]],
  pen: [['path',{d:'M13 21h8'}],['path',{d:'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z'}]],
  comment: [['path',{d:'M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719'}]],
  badge: [['path',{d:'M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76'}],['path',{d:'m16 9-5.5 5.5L8 12'}]],
  refresh: [['path',{d:'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8'}],['path',{d:'M21 3v5h-5'}],['path',{d:'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16'}],['path',{d:'M8 16H3v5'}]],
  target: [['circle',{cx:'12',cy:'12',r:'10'}],['circle',{cx:'12',cy:'12',r:'6'}],['circle',{cx:'12',cy:'12',r:'2'}]],
  clock: [['circle',{cx:'12',cy:'12',r:'10'}],['path',{d:'M12 6v6l4 2'}]],
  info: [['circle',{cx:'12',cy:'12',r:'10'}],['path',{d:'M12 16v-4'}],['path',{d:'M12 8h.01'}]],
  trash: [['path',{d:'M10 11v6'}],['path',{d:'M14 11v6'}],['path',{d:'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6'}],['path',{d:'M3 6h18'}],['path',{d:'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'}]],
  eye: [['path',{d:'M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0'}],['circle',{cx:'12',cy:'12',r:'3'}]],
  link: [['path',{d:'m11 6 1.5-1.5a5 5 0 0 1 8.415 3.51A5 5 0 0 1 19.5 11.5L18 13'}],['path',{d:'m13 18-1.5 1.5a5 5 0 0 1-8.415-3.51A5 5 0 0 1 4.5 12.5L6 11'}],['path',{d:'m9 15 6-6'}]],
  layers: [['path',{d:'M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z'}],['path',{d:'M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12'}],['path',{d:'M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17'}]],
  heart: [['path',{d:'M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5'}]],
  feather: [['path',{d:'M14.086 18.412A2 2 0 0 1 12.67 19H5v-7.672a2 2 0 0 1 .586-1.414L11.75 3.75a6 6 0 1 1 8.49 8.49z'}],['path',{d:'M16 8 2 22'}],['path',{d:'M17.488 15H9'}]],
  tidy: [['path',{d:'m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72'}],['path',{d:'m14 7 3 3'}],['path',{d:'M5 6v4'}],['path',{d:'M19 14v4'}],['path',{d:'M10 2v2'}],['path',{d:'M7 8H3'}],['path',{d:'M21 16h-4'}],['path',{d:'M11 3H9'}]],
  heading: [['path',{d:'M6 12h12'}],['path',{d:'M6 20V4'}],['path',{d:'M18 20V4'}]],
  scene: [['path',{d:'M3 12h5'}],['path',{d:'M16 12h5'}],['path',{d:'M12 8.5l3.5 3.5-3.5 3.5-3.5-3.5z'}]],
  letter: [['path',{d:'M17 5H3'}],['path',{d:'M21 12H8'}],['path',{d:'M21 19H8'}],['path',{d:'M3 12v7'}]],
  picture: [['rect',{width:'18',height:'18',x:'3',y:'3',rx:'2'}],['circle',{cx:'9',cy:'9',r:'2'}],['path',{d:'m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21'}]],
  history: [['path',{d:'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8'}],['path',{d:'M3 3v5h5'}],['path',{d:'M12 7v5l4 2'}]],
  typewriter: [['path',{d:'M3 5h18'}],['path',{d:'M3 12h18'}],['path',{d:'M3 19h10'}]],
  replace: [['path',{d:'M4 7h11l-3-3'}],['path',{d:'m15 7-3 3'}],['path',{d:'M20 17H9l3 3'}],['path',{d:'m9 17 3-3'}]],
  up: [['path',{d:'m18 15-6-6-6 6'}]],
  upload: [['path',{d:'M12 3v12'}],['path',{d:'m17 8-5-5-5 5'}],['path',{d:'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4'}]],
  calendar: [['path',{d:'M8 2v4'}],['path',{d:'M16 2v4'}],['rect',{width:'18',height:'18',x:'3',y:'4',rx:'2'}],['path',{d:'M3 10h18'}]],
  flag: [['path',{d:'M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 7.333 2q2 0 3.067-.8A1 1 0 0 1 20 4v10a1 1 0 0 1-.4.8A6 6 0 0 1 16 16c-3 0-5-2-8-2a6 6 0 0 0-4 1.528'}]],
  alert: [['path',{d:'m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3'}],['path',{d:'M12 9v4'}],['path',{d:'M12 17h.01'}]],
};
// Names the toolbar uses for the same pictures.
SHAPES.find = SHAPES.search;
SHAPES.focus = SHAPES.expand;
SHAPES.close = SHAPES.x;

const SVG_NS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, v);
  for (const k of kids.flat()) if (k !== null && k !== undefined) el.append(k);
  return el;
}
function icon(name, cls = '') {
  return svg('svg', { viewBox: '0 0 24 24', class: `icon${cls ? ` ${cls}` : ''}`, 'aria-hidden': 'true' }, SHAPES[name].map(([tag, attrs]) => svg(tag, attrs)));
}
