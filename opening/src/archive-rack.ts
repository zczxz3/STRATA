import layout from './rhine-room/layout.json';

export type Point = [number, number];
export type Face = 'side' | 'top' | 'front';
export type Corners = Record<'A' | 'B' | 'C' | 'D', Point>;
export const axes = { side: ['A','D','C'], top: ['A','B','D'], front: ['A','B','C'] } as const;
export const clamp = (value:number, min=0, max=1) => Math.min(max,Math.max(min,value));
export const smooth = (t:number) => t*t*(3-2*t);
export const modulo = (n:number, count:number) => ((n%count)+count)%count;
export const nearest = (index:number, at:number, count:number) => index + Math.round((at-index)/count)*count;

// Screen-space units are shared by the face textures, hit polygons and callouts.
export function camera(width:number, height:number, elevation=0, pitch=0) {
  const portrait = width<=740 && (height>=width || height>650);
  const scale = portrait ? Math.min(width/1160,height/1840) : Math.min(width/1850,height/1430);
  const centerX = width*(portrait ? .47 : .34), centerY = height*(portrait ? .40 : .53);
  const ox = centerX-990*scale, oy = centerY-820*scale;
  const {pos, fwd, right, up, f} = layout.camera;
  const cos=Math.cos(pitch), sin=Math.sin(pitch);
  const forward=fwd.map((v,i)=>v*cos-up[i]*sin), vertical=up.map((v,i)=>v*cos+fwd[i]*sin);
  const dot = (x:number,y:number,z:number,v:number[]) => x*v[0]+y*v[1]+z*v[2];
  function depth(x:number, y:number, z:number) { return dot(x-pos[0],y-pos[1],z-pos[2]-elevation,forward); }
  function project(x:number, y:number, z:number): Point {
    const d = depth(x,y,z);
    x-=pos[0]; y-=pos[1]; z-=pos[2]+elevation;
    return [ox+(layout.size[0]/2+f*dot(x,y,z,right)/d)*scale,
            oy+(layout.size[1]/2-f*dot(x,y,z,vertical)/d)*scale];
  }
  function corners(x:number,y:number,z:number): Corners {
    const [half, thick, high] = layout.box;
    return { A:project(x-half,y-thick,z+high), B:project(x+half,y-thick,z+high),
             C:project(x-half,y-thick,z), D:project(x-half,y+thick,z+high) };
  }
  return {scale,ox,oy,portrait,depth,project,corners};
}

export function fit(src:ReadonlyArray<readonly number[]>, dst:ReadonlyArray<Point>) {
  const [[x,y],p,q]=src, [[u,v],s,t]=dst;
  const px=p[0]-x, py=p[1]-y, qx=q[0]-x, qy=q[1]-y, det=px*qy-py*qx;
  const a=((s[0]-u)*qy-(t[0]-u)*py)/det, c=((t[0]-u)*px-(s[0]-u)*qx)/det;
  const b=((s[1]-v)*qy-(t[1]-v)*py)/det, d=((t[1]-v)*px-(s[1]-v)*qx)/det;
  return new DOMMatrix([a,b,c,d,u-a*x-c*y,v-b*x-d*y]);
}
export function mapPoint(m:DOMMatrix, point:readonly number[]): Point {
  return [m.a*point[0]+m.c*point[1]+m.e, m.b*point[0]+m.d*point[1]+m.f];
}
export function contains(poly:Point[], x:number, y:number) {
  let inside=false;
  for (let i=0,j=poly.length-1; i<poly.length; j=i++) {
    const [ax,ay]=poly[i], [bx,by]=poly[j];
    if ((ay>y)!==(by>y) && x<(bx-ax)*(y-ay)/(by-ay)+ax) inside=!inside;
  }
  return inside;
}
export function canvasPen(canvas:HTMLCanvasElement, width:number, height:number) {
  const ratio=Math.min(devicePixelRatio,1.5);
  if (canvas.width!==Math.round(width*ratio) || canvas.height!==Math.round(height*ratio)) {
    canvas.width=Math.round(width*ratio); canvas.height=Math.round(height*ratio);
  }
  const p=canvas.getContext('2d')!;
  p.setTransform(ratio,0,0,ratio,0,0); p.clearRect(0,0,width,height);
  return p;
}
