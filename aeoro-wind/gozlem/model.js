// Fixed camera and illumination are required for comparable frame descriptions.
export const WIDTH = 64;
export const HEIGHT = 48;
export const LABELS = ['clear', 'visible'];
export function frameFeatures(rgba) {
  if (rgba.length !== WIDTH * HEIGHT * 4) throw new Error('Kare boyutu uyumsuz.');
  const gray = new Float32Array(WIDTH * HEIGHT);
  const tiles = new Array(16).fill(0);
  let squared = 0, edgeX = 0, edgeY = 0;
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const i = y * WIDTH + x, j = 4 * i;
      const v = (0.299*rgba[j] + 0.587*rgba[j+1] + 0.114*rgba[j+2])/255;
      gray[i] = v;
      tiles[Math.floor(y*4/HEIGHT)*4 + Math.floor(x*4/WIDTH)] += v;
      squared += v*v;
      if (x > 0) edgeX += Math.abs(v-gray[i-1]);
      if (y > 0) edgeY += Math.abs(v-gray[i-WIDTH]);
    }
  }
  const n = WIDTH*HEIGHT;
  const mean = tiles.reduce((a,b)=>a+b,0)/n;
  return [...tiles.map(t=>16*t/n), Math.sqrt(Math.max(0,squared/n-mean*mean)), edgeX/((WIDTH-1)*HEIGHT),edgeY/(WIDTH*(HEIGHT-1))];
}
export function distance(a,b) {
  return Math.sqrt(a.reduce((v,k,i)=>v+(k-b[i])**2,0)/a.length);
}
export class VisibilityModel {
  constructor() { this.samples={clear:[], visible:[]}; }
  ready() { return LABELS.every(k=>this.samples[k].length>=3); }
  recorded(v) { return LABELS.some(k=>this.samples[k].some(x=>distance(x,v)<0.001)); }
  add(label,v) {
    if (!LABELS.includes(label)) throw new Error('Geçersiz sınıf.');
    if(this.recorded(v)) return false;
    this.samples[label].push([...v]); return true;
  }
  predict(v) {
    if (!this.ready()) return 'untrained';
    const ranked=LABELS.flatMap(k=>this.samples[k].map(s=>({k,d:distance(v,s)}))).sort((a,b)=>a.d-b.d);
    const top=ranked.slice(0,3);
    const winner=top.filter(nn=>nn.k==='visible').length>=2?'visible':'clear';
    const same=ranked.filter(nn=>nn.k===winner);
    const other=ranked.find(nn=>nn.k!==winner);
    const calibration=this.samples[winner];
    const nearRadii=calibration.map((s,i)=>Math.min(...calibration.filter((_,j)=>i!==j).map(t=>distance(s,t)))).sort((a,b)=>a-b);
    const radius=Math.max(0.025, 3*nearRadii[Math.floor(nearRadii.length/2)]);
    if(same[0].d>radius || same[0].d>=0.85*other.d) return 'uncertain';
    return winner;
  }
}
