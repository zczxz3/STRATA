import * as T from 'three';
import {shelfLighting} from './field-mode';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import layout from './rhine-room/layout.json';
import moldingUrl from './rhine-room/inspect-00.webp';
import { loadShelfArt } from './shelf-art';
import { readStudioReflections, studioCube } from './shelf-reflections';
export { preloadStudioFile } from './shelf-reflections';
import type { ShelfAlbum } from './album-shelf';
import { printCover, printSleeveInsert, sleeveInsert } from './case-print';
import { createInspectionSurface, inspectionAngle, inspectionFrame } from './inspection-surface';
import { clamp, modulo, nearest, smooth, type Point } from './archive-rack';
import { rackSlotOccupied } from './rack-slots';
import type { Hit, RoomState } from './case-renderer';

const [half, rim, height] = layout.box;
const width = 2 * half, depth = 2 * rim;
const sky = 11, distance = 44;
const phase = (t:number, a:number, b:number) => smooth(clamp((t-a)/(b-a)));
const mix = T.MathUtils.lerp;
const overhead = new T.Quaternion().setFromEuler(new T.Euler(-Math.PI/2,0,0));
const v = (x=0,y=0,z=0) => new T.Vector3(x,y,z);
const rackPosition = v(layout.camera.pos[0],layout.camera.pos[2],-layout.camera.pos[1]);
const rackDirection = v(layout.camera.fwd[0],layout.camera.fwd[2],-layout.camera.fwd[1]);
type Target = {x:number;y:number;width:number;image:HTMLImageElement|null};
type SleevePrint = {
  album:ShelfAlbum; face:T.MeshBasicMaterial; slip:T.MeshBasicMaterial;
  mistFace:T.MeshBasicMaterial; mistSlip:T.MeshBasicMaterial; load:AbortController; users:number;
};
type Actor = {
  mesh:T.Group; print:SleevePrint; coverMesh:T.Mesh<T.PlaneGeometry,T.MeshBasicMaterial>; labelMesh:T.Mesh<T.PlaneGeometry,T.MeshBasicMaterial>;
  slotC:number; slotR:number;
};
type FlatOrigin = {c:number;slotC:number;slotR:number;tile:Target;lane:number};
type FlatLayout = {targets:Map<string,Target>; origins:Map<string,FlatOrigin>; clip:DOMRect};
const id = (c:number,r:number) => c+'/'+r;
const focusColumn=(s:RoomState)=>s.slotC ?? nearest(s.column,s.colAt,s.columns.length);
const focusRow=(s:RoomState)=>s.slotR ?? nearest(s.row,s.rowAt,s.columns[s.column].albums.length);

// The selected sleeve's lift and reveal do not move the surrounding slots.
function sameRackPose(a:RoomState|undefined,b:RoomState) {
  return a?.columns===b.columns && a.column===b.column && a.row===b.row &&
    a.slotC===b.slotC && a.slotR===b.slotR &&
    a.colAt===b.colAt && a.rowAt===b.rowAt && a.waveColumn===b.waveColumn && a.waveRow===b.waveRow &&
    a.hoverStrength===b.hoverStrength && a.hovered?.column===b.hovered?.column && a.hovered?.row===b.hovered?.row;
}

function convexHull(points:Point[]) {
  points.sort((a,b)=>a[0]-b[0] || a[1]-b[1]);
  const side = (list:Point[]) => {
    const hull:Point[]=[];
    for (const p of list) {
      while (hull.length>=2) {
        const a=hull[hull.length-2], b=hull[hull.length-1];
        if ((b[0]-a[0])*(p[1]-a[1])>(b[1]-a[1])*(p[0]-a[0])) break;
        hull.pop();
      }
      hull.push(p);
    }
    hull.pop(); return hull;
  };
  return [...side(points),...side(points.reverse())];
}

function studioReflections(renderer:T.WebGLRenderer) {
  const studio=new T.Scene();
  studio.background=new T.Color(0x283236);
  const panels=[
    {position:v(-6,6,2),size:[2.7,10],radiance:4.2},
    {position:v(5,2,5),size:[.85,10],radiance:2.8},
    {position:v(1,7,-3),size:[8,4],radiance:1.8},
    {position:v(-5,-2,-3),size:[4,6],radiance:.09}
  ].map(({position,size,radiance})=>{
    const panel=new T.Mesh(new T.PlaneGeometry(size[0],size[1]),new T.MeshBasicMaterial({
      color:new T.Color(radiance,radiance,radiance),side:T.DoubleSide
    }));
    panel.position.copy(position);panel.lookAt(0,0,0);studio.add(panel);return panel;
  });
  const generator=new T.PMREMGenerator(renderer);
  const environment=generator.fromScene(studio,.025,.1,30,{size:128});
  generator.dispose();
  for(const panel of panels){panel.geometry.dispose();panel.material.dispose();}
  return environment;
}

export async function prepareSolidShelf() {
  const pixels=await readStudioReflections();
  return (stage:HTMLElement)=>createSolidShelf(stage,pixels);
}

/** One physical sleeve per occupied slot. Rack and tray are poses of the same mesh. */
export function createSolidShelf(stage:HTMLElement, pixels?:Uint16Array) {
  const canvas=document.createElement('canvas');
  canvas.className='solid-room'; canvas.setAttribute('aria-hidden','true');
  const context=canvas.getContext('webgl2',{alpha:true,antialias:true,premultipliedAlpha:true});
  if (!context) return;
  let gl:T.WebGLRenderer;
  try { gl=new T.WebGLRenderer({canvas,context,alpha:true,antialias:true}); }
  catch { return; }
  gl.setPixelRatio(Math.min(devicePixelRatio,2));
  let lighting=shelfLighting();
  const backdrop=lighting.floor;
  gl.setClearColor(backdrop,1);
  stage.prepend(canvas);
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(35,1,.15,180);
  scene.background=new T.Color(backdrop);
  const environment=pixels ? studioCube(pixels) : studioReflections(gl);
  scene.environment=environment.texture;
  const fog=new T.FogExp2(backdrop,.025);scene.fog=fog;
  const light=new T.DirectionalLight(0xfffdf5,1.3);
  light.position.set(-5,12,7);
  const fill=new T.HemisphereLight(0xffffff,0xb0c0c4,lighting.fill);
  light.layers.enable(1);fill.layers.enable(1);scene.add(light,fill);
  const body=new RoundedBoxGeometry(width,height,depth,3,.057);
  const front=new T.PlaneGeometry(width-.055,height-.055);
  // Printed inserts lie flush in the molded recesses. They have their own UVs
  // and use the main viewport resolution, independent of the refraction framebuffer.
  function insertGeometry(x:number,y:number,w:number,h:number,fold=0) {
    const fw=width-.055,fh=height-.055;
    const sheet=new T.PlaneGeometry(fw*w/925.5,fh*h/722,fold?2:1);
    if(fold) {
      const {position,uv}=sheet.attributes;
      for(let i=0;i<position.count;i++) {
        if(uv.getX(i)===0) position.setZ(i,-depth*.33);
        if(uv.getX(i)===.5) {
          uv.setX(i,fold/w);
          position.setX(i,fw*(fold-w/2)/925.5);
        }
      }
      sheet.computeVertexNormals();
    }
    return sheet.translate(fw*((x+w/2)/925.5-.5),fh*(.5-(y+h/2)/722),rim+.008);
  }
  const artworkPlane=insertGeometry(328,91,542,542);
  const labelPlane=insertGeometry(sleeveInsert.x,sleeveInsert.y,sleeveInsert.w,sleeveInsert.h,sleeveInsert.fold);
  const shell=new T.MeshPhysicalMaterial({
    color:0xfdffff,metalness:0,roughness:.023,transmission:1,thickness:.085,ior:1.49,fog:false,
    attenuationColor:0xd9f0f1,attenuationDistance:5,clearcoat:.10,clearcoatRoughness:.045,
    specularIntensity:.58,envMapIntensity:.52
  });
  const blank=new T.MeshStandardMaterial({color:lighting.rails,roughness:.34,metalness:.32,envMapIntensity:.4});
  const spineMaterial=new T.MeshStandardMaterial({color:0xc5d1d2,roughness:.20,metalness:.42,fog:false});
  const hardware=[
    new T.BoxGeometry(.043,height-.13,depth*.9).translate(-half+.015,0,0),
    new T.BoxGeometry(width-.16,.024,.030).translate(0,height/2-.061,rim),
    new T.BoxGeometry(width-.16,.026,.036).translate(0,-height/2+.054,rim),
    ...[[-.46,-.46],[.46,.46]].map(([x,y])=>
      new T.CylinderGeometry(.038,.047,.022,12).rotateX(Math.PI/2).translate(x*width,y*height,rim+.012))
  ];
  const rimGeometry=mergeGeometries(hardware);
  hardware.forEach(piece=>piece.dispose());
  const rails=[
    ...[-1,1].map(sign=>new T.BoxGeometry(width,.045,depth).translate(0,sign*(height-.045)/2,0)),
    ...[-1,1].map(sign=>new T.BoxGeometry(.078,height,depth).translate(sign*(width-.078)/2,0,0))
  ];
  const stock=new T.InstancedMesh(mergeGeometries(rails),blank,11*65);
  rails.forEach(rail=>rail.dispose());
  const stockPrint=new T.MeshBasicMaterial({color:lighting.faces,alphaTest:.48,visible:false});
  const stockFaces=new T.InstancedMesh(front,stockPrint,stock.instanceMatrix.count);
  stock.frustumCulled=stockFaces.frustumCulled=false;
  scene.add(stock,stockFaces);
  const actors=new Map<string,Actor>();
  const prints=new Map<string,SleevePrint>();
  const engraving=new T.MeshBasicMaterial({transparent:true,opacity:.47,depthWrite:false,visible:false,fog:false});
  const engravedFront=front.clone().translate(0,0,rim+.006);
  // Six columns by twenty rows is the largest rack window. Individual meshes
  // stay available for picking, the extracted sleeve and the flat flight.
  const rackBatches=new Set<T.InstancedMesh>();
  function rackBatch(geometry:T.BufferGeometry, material:T.Material) {
    const batch=new T.InstancedMesh(geometry,material,120);
    batch.count=0;batch.visible=false;batch.frustumCulled=false;
    batch.instanceMatrix.setUsage(T.DynamicDrawUsage);
    rackBatches.add(batch);scene.add(batch);
    return batch;
  }
  function releaseBatch(batch:T.InstancedMesh) {
    scene.remove(batch);rackBatches.delete(batch);batch.dispose();
  }
  const shells=rackBatch(body,shell), spines=rackBatch(rimGeometry,spineMaterial), fronts=rackBatch(engravedFront,engraving);
  const printedBatches=new Map<SleevePrint,{cover:T.InstancedMesh;label:T.InstancedMesh}>();
  let w=0,h=0,disposed=false,active=false,textureFrame=0;
  let lastRack:RoomState|undefined;
  let focus=0, surfaceVersion=-1;
  const surface=createInspectionSurface(redrawTextures),surfaceMap=new T.Texture();
  surfaceMap.colorSpace=T.SRGBColorSpace;
  surfaceMap.generateMipmaps=false;surfaceMap.minFilter=T.LinearFilter;
  const mat=new T.ShaderMaterial({
    uniforms:{sheet:{value:surfaceMap},amount:{value:0}},
    vertexShader:'varying vec2 coord; void main(){coord=uv;gl_Position=vec4(position.xy,0.99999,1.0);}',
    fragmentShader:`uniform sampler2D sheet; uniform float amount; varying vec2 coord;
      void main(){ gl_FragColor=vec4(texture2D(sheet,coord).rgb,amount);
        #include <colorspace_fragment>
      }`,
    // Draw beneath the refractive shell, including in its transmission pass.
    blending:T.CustomBlending,blendSrc:T.SrcAlphaFactor,blendDst:T.OneMinusSrcAlphaFactor,
    depthTest:false,depthWrite:false
  });
  const tabletop=new T.Mesh(new T.PlaneGeometry(2,2),mat);
  tabletop.frustumCulled=false;tabletop.renderOrder=-1;tabletop.layers.set(1);
  tabletop.visible=false;scene.add(tabletop);
  const roomPaper=scene.background;
  const inspectionTilt=new T.Quaternion().setFromEuler(new T.Euler(-.055,-.13,inspectionAngle));
  // Three owns a refraction buffer per camera. Keeping the two sizes on
  // separate cameras avoids reallocating a multisampled framebuffer on landing.
  const movingCamera=camera.clone();
  const canCrop=CSS.supports('object-view-box','inset(0)');
  let drawWidth=0,drawHeight=0;
  const movingRefractionScale=()=>Math.min(.5,640/Math.max(drawWidth,drawHeight));
  let moving=false;
  let rackDrawn=false,programsWarm=false,warming=false,idle=0;
  let restingProgramsQueued=false;

  let still:HTMLCanvasElement|undefined, restTimer=0;
  function discardStill() {
    window.clearTimeout(restTimer);
    if (!still) return;
    still.remove();
    still.width=still.height=1;
    still=undefined;
    drawWidth=drawHeight=0;
  }

  function scheduleBufferRelease() {
    window.clearTimeout(restTimer);
    if (!active || moving || !lastRack || (focus!==0 && focus!==1)) return;
    restTimer=window.setTimeout(()=>{
      if (!active || disposed || !w || !h || document.hidden || gl.getContext().isContextLost()) return;
      const image=document.createElement('canvas');
      image.width=canvas.width; image.height=canvas.height;
      const ctx=image.getContext('2d',{alpha:false});
      if (!ctx) return;
      // The browser may discard the default framebuffer after presenting.
      // Copy a freshly drawn frame before giving its multisampled attachments back.
      gl.clear();
      renderScene();
      ctx.drawImage(canvas,0,0);
      image.className='rack-still';
      image.setAttribute('aria-hidden','true');
      canvas.after(image);still=image;
      gl.setDrawingBufferSize(1,1,1);
      drawWidth=drawHeight=1;
      // Three resizes its refraction attachment on the next draw for this camera.
      renderScene();
    },5000);
  }

  function renderScene() {
    if (lighting!==shelfLighting()) {
      lighting=shelfLighting();
      roomPaper.set(lighting.floor);fog.color.set(lighting.floor);gl.setClearColor(lighting.floor);
      blank.color.setHex(lighting.rails);stockPrint.color.setHex(lighting.faces);fill.intensity=lighting.fill;
    }
    const view=moving?movingCamera.copy(camera,false):camera;
    gl.transmissionResolutionScale=moving ? movingRefractionScale() : 1;
    view.layers.set(0);
    // Render the neighbours directly at the motion viewport's resolution.
    // Copying the browser framebuffer into a texture can stall the GPU on return.
    if(focus<1) {gl.render(scene,view);rackDrawn=true;}
    if(!focus) return;
    prepareTabletop();
    mat.uniforms.amount.value=focus;
    // Composite just the extracted album above the receding rack. At rest only one pass runs.
    view.layers.set(1);tabletop.visible=true;
    scene.background=null;gl.autoClear=false;
    gl.clearDepth();gl.render(scene,view);
    gl.autoClear=true;scene.background=roomPaper;
    tabletop.visible=false;view.layers.set(0);
  }

  function prepareTabletop() {
    const sheet=surface.image(w,h,w<=740 && (h>=w || h>650));
    if(surfaceVersion!==surface.version) {
      surfaceMap.image=sheet;surfaceMap.needsUpdate=true;surfaceVersion=surface.version;
      gl.initTexture(surfaceMap);
    }
  }

  function scheduleWarmup() {
    if(idle || warming || !window.requestIdleCallback || programsWarm)return;
    idle=window.requestIdleCallback(()=>{
      idle=0;
      if(!active || disposed || moving || !lastRack || gl.getContext().isContextLost())return;
      // The inspection backdrop is only needed once a sleeve is opened.
      // Direct links can open the inspection before the rack has been drawn.
      warming=true;
      void gl.compileAsync(scene,camera).then(()=>{
        programsWarm=true;
      }).catch(()=>{}).finally(()=>{warming=false;});
    });
  }

  function redrawTextures() {
    if (!textureFrame && active && !disposed) textureFrame=requestAnimationFrame(()=>{
      textureFrame=0;
      if (!active || disposed) return;
      if (still && lastRack) paint(lastRack,0);
      else {renderScene();scheduleBufferRelease();}
    });
  }
  function restored() {
    restingProgramsQueued=false;
    rackDrawn=programsWarm=false;
    redrawTextures();scheduleWarmup();
  }
  canvas.addEventListener('webglcontextrestored',restored);
  function printTexture(image:HTMLImageElement|HTMLCanvasElement) {
    const texture=new T.Texture(image);
    texture.colorSpace=T.SRGBColorSpace; texture.anisotropy=gl.capabilities.getMaxAnisotropy();
    texture.needsUpdate=true;
    return texture;
  }
  const emptyCover=printTexture(printCover());
  function labelTexture(album:ShelfAlbum) {
    return printTexture(printSleeveInsert(album));
  }
  const moldSource=new Image();
  let molding:T.CanvasTexture|undefined;
  moldSource.onload=()=>{
    if (disposed) return;
    const sheet=document.createElement('canvas');sheet.width=moldSource.naturalWidth;sheet.height=moldSource.naturalHeight;
    const p=sheet.getContext('2d')!;p.drawImage(moldSource,0,0);
    p.scale(sheet.width/925.5,sheet.height/722);
    // The photographed master includes a specimen number where the real slip sits.
    p.clearRect(103,97,216,290);
    molding=new T.CanvasTexture(sheet);
    molding.colorSpace=T.SRGBColorSpace;
    molding.anisotropy=Math.min(8,gl.capabilities.getMaxAnisotropy());
    for (const material of [stockPrint,engraving]) {
      material.map=molding;material.needsUpdate=true;material.visible=true;
    }
    redrawTextures();
  };
  moldSource.src=moldingUrl;
  function setCover(print:SleevePrint, texture:T.Texture) {
    if (print.face.map!==emptyCover) print.face.map?.dispose();
    print.face.map=print.mistFace.map=texture;
  }
  function coverTexture(image:HTMLImageElement) {
    const w=image.naturalWidth,h=image.naturalHeight;
    if (w===h) return printTexture(image);
    const sheet=document.createElement('canvas'),side=Math.max(w,h);
    sheet.width=sheet.height=side;
    const p=sheet.getContext('2d')!;
    p.fillStyle='#f8f9f6';p.fillRect(0,0,side,side);
    p.drawImage(image,(side-w)/2,(side-h)/2,w,h);
    return printTexture(sheet);
  }
  function updatePrint(album:ShelfAlbum, image?:HTMLImageElement|null) {
    let print=prints.get(album.key);
    const old=print?.album;
    if (!print) {
      const face=new T.MeshBasicMaterial({map:emptyCover,fog:false,side:T.DoubleSide});
      const slip=new T.MeshBasicMaterial({map:labelTexture(album),fog:false,side:T.DoubleSide});
      const mistFace=face.clone(),mistSlip=slip.clone();
      mistFace.fog=mistSlip.fog=true;
      print={album,face,slip,mistFace,mistSlip,load:new AbortController(),users:0};
      prints.set(album.key,print);
    } else if (old===album) return print;
    if (old && (old.fileNo!==album.fileNo || old.title!==album.title || old.artist!==album.artist || old.date!==album.date ||
        old.genre!==album.genre || old.count!==album.count || old.seconds!==album.seconds || old.codec!==album.codec)) {
      print.slip.map?.dispose();
      print.slip.map=print.mistSlip.map=labelTexture(album);
    }
    print.album=album;
    if (!old || old.art!==album.art || old.bundled!==album.bundled) {
      if (old) {print.load.abort();print.load=new AbortController();}
      setCover(print,emptyCover);
      const {signal}=print.load,current=print;
      if (image?.naturalWidth) setCover(print,coverTexture(image));
      else void loadShelfArt(album.art,album.bundled,signal).then(cover=>{
        if (!signal.aborted && cover) {setCover(current,coverTexture(cover));redrawTextures();}
      }).catch(()=>{ /* Keep the printed sleeve if this cover cannot be drawn. */ });
    }
    return print;
  }
  function release(actor:Actor) {
    scene.remove(actor.mesh);
    actor.print.users--;
  }
  function prunePrints() {
    for (const [key,p] of prints) {
      if (p.users) continue;
      const batches=printedBatches.get(p);
      if (batches) {releaseBatch(batches.cover);releaseBatch(batches.label);printedBatches.delete(p);}
      p.load.abort();
      if (p.face.map!==emptyCover) p.face.map?.dispose();
      p.slip.map?.dispose();
      for (const material of [p.face,p.slip,p.mistFace,p.mistSlip]) material.dispose();
      prints.delete(key);
    }
  }
  let inventory:RoomState|undefined, inventoryFlat:FlatLayout|undefined;
  function ensure(state:RoomState,flat?:FlatLayout,covers?:Map<ShelfAlbum,HTMLImageElement>) {
    if (inventory?.columns===state.columns && inventory.colAt===state.colAt && inventory.rowAt===state.rowAt &&
        focusColumn(inventory)===focusColumn(state) && focusRow(inventory)===focusRow(state) && inventoryFlat===flat) return;
    inventory=state; inventoryFlat=flat;
    const keep=new Set<string>();
    function slot(slotC:number,slotR:number) {
      const key=id(slotC,slotR);
      if (keep.has(key)) return;
      keep.add(key);
      const c=modulo(slotC,state.columns.length), rows=state.columns[c].albums;
      const r=modulo(slotR,rows.length), album=rows[r];
      let actor=actors.get(key);
      if (actor && actor.print.album.key!==album.key) {
        release(actor); actors.delete(key); actor=undefined;
      }
      const print=updatePrint(album,flat?.origins.get(key)?.tile.image ?? covers?.get(album));
      if (actor) return;
      const mesh=new T.Group();
      const coverMesh=new T.Mesh(artworkPlane,print.face),labelMesh=new T.Mesh(labelPlane,print.slip);
      const markings=new T.Mesh(engravedFront,engraving);
      mesh.add(new T.Mesh(body,shell),coverMesh,labelMesh,markings,new T.Mesh(rimGeometry,spineMaterial));
      scene.add(mesh); print.users++;
      actors.set(key,{mesh,print,coverMesh,labelMesh,slotC,slotR});
    }
    const centerC=Math.round(state.colAt),centerR=Math.round(state.rowAt);
    for(let c=centerC-2;c<=centerC+3;c++) {
      const n=state.columns[modulo(c,state.columns.length)].albums.length;
      for(let r=centerR-9;r<=centerR+10;r++) {
        if (rackSlotOccupied(c,r,state.colAt,state.rowAt,state.columns.length,n)) slot(c,r);
      }
    }
    slot(focusColumn(state),focusRow(state));
    if (flat) for(const origin of flat.origins.values()) slot(origin.slotC,origin.slotR);
    for(const [key,actor] of actors) if (!keep.has(key)) {release(actor); actors.delete(key);}
    prunePrints();
  }
  function bottom(state:RoomState,c:number,r:number) {
    const cs=c-state.waveColumn,rs=r-state.waveRow, wave=layout.wave;
    const hover=state.hovered ? .57*state.hoverStrength*Math.exp(-3*(c-state.hovered.column)**2-(r-state.hovered.row)**2/6) : 0;
    return wave.h*Math.exp(-((rs/wave.r)**2+(cs/wave.c)**2))+layout.pick*Math.exp(-7*(cs*cs+rs*rs))+hover;
  }
  type PickItem={hit:Hit;distance:number};
  const frustum=new T.Frustum(), viewProjection=new T.Matrix4(), bounds=new T.Box3();
  const stockExtent=v(half,height/2,rim+.004);
  const visibleNeighbours:Actor[]=[];
  let rackWasBatched=false;
  function batchRack(heroKey:string, enabled:boolean) {
    if (!enabled && !rackWasBatched) return;
    rackWasBatched=enabled;
    for (const batch of rackBatches) batch.count=0;
    if (enabled) frustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    visibleNeighbours.length=0;
    for (const [key,a] of actors) {
      const {mesh}=a, batch=enabled && mesh.visible && key!==heroKey;
      const [bodyMesh,cover,label,markings,spineMesh]=mesh.children;
      bodyMesh.visible=spineMesh.visible=markings.visible=!batch;
      cover.visible=label.visible=!batch || a.print.users===1;
      if (!batch) continue;
      bounds.min.copy(mesh.position).sub(stockExtent);bounds.max.copy(mesh.position).add(stockExtent);
      if (frustum.intersectsBox(bounds)) visibleNeighbours.push(a);
    }
    // Blend the engraved marks from back to front. Submit the refractive shells
    // in the reverse order so nearer glass can depth-reject obscured fragments.
    const elements=camera.matrixWorldInverse.elements;
    visibleNeighbours.sort((a,b)=>{
      const p=a.mesh.position,q=b.mesh.position;
      return (p.x-q.x)*elements[2]+(p.y-q.y)*elements[6]+(p.z-q.z)*elements[10];
    });
    shells.count=visibleNeighbours.length;
    for (const [index,a] of visibleNeighbours.entries()) {
      const matrix=a.mesh.matrixWorld;
      shells.setMatrixAt(shells.count-1-index,matrix);
      spines.setMatrixAt(spines.count++,matrix);
      fronts.setMatrixAt(fronts.count++,matrix);
      if (a.print.users===1) continue;
      let prints=printedBatches.get(a.print);
      if (!prints) {
        prints={cover:rackBatch(artworkPlane,a.print.face),label:rackBatch(labelPlane,a.print.slip)};
        printedBatches.set(a.print,prints);
      }
      prints.cover.setMatrixAt(prints.cover.count++,matrix);
      prints.label.setMatrixAt(prints.label.count++,matrix);
    }
    for (const batch of rackBatches) {
      batch.visible=batch.count>0;
      if (batch.visible) {
        batch.instanceMatrix.clearUpdateRanges();batch.instanceMatrix.addUpdateRange(0,batch.count*16);
        batch.instanceMatrix.needsUpdate=true;
      }
    }
  }
  let stockPose:RoomState|undefined, stockPicks:PickItem[]|undefined;
  function populateStock(state:RoomState,picks?:PickItem[]) {
    const occupied=new Set(Array.from(actors.values(),a=>id(a.slotC,a.slotR)));
    const matrix=new T.Matrix4(),center=v(); let i=0;
    frustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    for(let c=Math.round(state.colAt)-3;c<=Math.round(state.colAt)+7;c++) {
      for(let r=Math.round(state.rowAt)-36;r<=Math.round(state.rowAt)+28;r++) {
        if (occupied.has(id(c,r))) continue;
        center.set((c-state.colAt)*layout.dx,bottom(state,c,r)+height/2,(r-state.rowAt)*layout.dy);
        bounds.min.copy(center).sub(stockExtent);bounds.max.copy(center).add(stockExtent);
        if(!frustum.intersectsBox(bounds)) continue;
        matrix.makeTranslation(center.x,center.y,center.z);
        if (picks) {
          const z=center.clone().applyMatrix4(camera.matrixWorldInverse).z;
          const pts:Point[]=[];
          for(const dx of [-half,half]) for(const dy of [-height/2,height/2]) for(const dz of [-rim,rim]) {
            pts.push(project(v(dx,dy,dz).add(center)));
          }
          picks.push({hit:{column:c,row:r,occupied:false,order:0,poly:convexHull(pts)},distance:z});
        }
        stock.setMatrixAt(i,matrix); matrix.elements[14]+=rim+.003; stockFaces.setMatrixAt(i++,matrix);
      }
    }
    for(const mesh of [stock,stockFaces]) {mesh.count=i;mesh.instanceMatrix.needsUpdate=true;}
  }
  function project(point:T.Vector3):Point {
    point.project(camera);return [(point.x+1)*w/2,(1-point.y)*h/2];
  }
  function paint(state:RoomState,t:number,flat?:FlatLayout) {
    active=true;
    discardStill();
    if(textureFrame){cancelAnimationFrame(textureFrame);textureFrame=0;}
    const sw=stage.clientWidth,sh=stage.clientHeight;
    focus=t===0 && !flat ? state.reveal : 0;
    moving=flat ? t>0 && t<1 : state.inMotion ?? ((state.lift>0 && state.lift<1) || (focus>0 && focus<1));
    const displayRatio=Math.min(devicePixelRatio,2);
    // Keep type, hit targets and the camera in CSS pixels. Only the 3D surface
    // samples fewer pixels in motion; small surfaces retain their full density.
    const motionRatio=Math.max(displayRatio*.68,Math.sqrt(680_000/Math.max(1,sw*sh)));
    const ratio=moving && !flat && canCrop ? Math.min(displayRatio,motionRatio) : displayRatio;
    if (!drawWidth || sw!==w || sh!==h || displayRatio!==gl.getPixelRatio()) {
      w=sw;h=sh;gl.setDrawingBufferSize(w,h,displayRatio);stockPose=undefined;
      drawWidth=drawHeight=0;
    }
    // Draw into the lower left of the same backing store. Expanding this crop
    // keeps the projected album in place without reallocating on each landing.
    const dw=Math.floor(w*ratio),dh=Math.floor(h*ratio);
    if (dw!==drawWidth || dh!==drawHeight) {
      drawWidth=dw;drawHeight=dh;
      gl.setViewport(0,0,dw/displayRatio,dh/displayRatio);
      if (ratio<displayRatio) canvas.style.setProperty('object-view-box',
        'inset('+(canvas.height-dh)+'px '+(canvas.width-dw)+'px 0 0)');
      else canvas.style.removeProperty('object-view-box');
    }
    const hits:Hit[]=[]; let anchor:Point=[w*.33,h*.4];
    const portrait=w<=740 && (h>=w || h>650);
    if (!w || !h || !state.columns.length) return {hits,anchor,portrait,transfer:undefined};
    const lift=phase(t,.14,.47), tilt=phase(t,.47,.70), spread=phase(t,.70,.96);
    const turn=phase(t,.24,.96), layers=phase(t,.52,.70)*(1-phase(t,.96,1));
    const rackScale=portrait?Math.min(w/1160,h/1840):Math.min(w/1850,h/1430);
    const rackF=layout.camera.f*rackScale, units=(portrait?9:15)/w, flatF=distance/units;
    const aerial=phase(t,.42,.68)*(1-phase(t,.70,.97));
    const focal=mix(rackF,flatF,turn)/(1+.60*aerial);
    const cx=w*(portrait?.47:.34)+(1280-990)*rackScale,cy=h*(portrait?.40:.53)+(790-820)*rackScale;
    const px=mix(cx,w/2,turn),py=mix(cy,h/2,turn);
    camera.aspect=w/h; camera.fov=T.MathUtils.radToDeg(2*Math.atan(h/(2*focal))); camera.updateProjectionMatrix();
    camera.projectionMatrix.elements[8]=1-2*px/w; camera.projectionMatrix.elements[9]=2*py/h-1;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    camera.position.copy(rackPosition); camera.up.set(0,1,0); camera.lookAt(rackPosition.clone().add(rackDirection));
    const rackOrientation=camera.quaternion.clone();
    const pivot=rackPosition.clone().addScaledVector(rackDirection,distance);
    pivot.y+=lift*sky*.88; pivot.lerp(v(0,sky+height/2,0),turn);
    camera.quaternion.slerp(overhead,turn);
    camera.position.copy(v(0,0,distance).applyQuaternion(camera.quaternion).add(pivot)); camera.updateMatrixWorld();
    ensure(state,flat);
    const heroKey=id(focusColumn(state),focusRow(state));
    stock.visible=stockFaces.visible=t<.70 && focus<1;
    const orders:PickItem[]=[];
    if (stock.visible) {
      const wash=phase(t,.28,.69);
      // The inspection tabletop fades in above the surrounding slots.
      fog.density=mix(.025,.12,wash);
    }
    const ang=tilt*Math.PI/2, sin=Math.sin(ang);
    // Open one row pitch for each sleeve's projected height before it tips.
    // Once horizontal, each translating face travels at a different altitude.
    const columnPitch=new Map<number,number>();
    const scaleTime=phase(t,.47,.69);
    const scaleFor=(target?:Target)=>{
      const end=target?target.width*units/width:1;
      return end<1?mix(1,end,scaleTime):mix(1,end,spread);
    };
    if (flat) for (const {c,tile} of flat.origins.values())
      columnPitch.set(c,Math.max(columnPitch.get(c)||0,Math.min(1,scaleFor(tile))));
    for (const [key,a] of actors) {
      const {mesh,slotC:c,slotR:r}=a,hero=key===heroKey;
      const layer=hero && focus>0 ? 1 : 0;
      for(const child of mesh.children) child.layers.set(layer);
      const x=(c-state.colAt)*layout.dx, row=r-state.rowAt;
      const rest=bottom(state,c,r)+(hero?state.lift*.78:0);
      const origin=flat?.origins.get(key),target=origin?.tile;
      const scale=scaleFor(target);
      mesh.scale.setScalar(scale);
      mesh.rotation.set(-ang,0,0);
      const pitch=origin ? columnPitch.get(origin.c) ?? 1 : 1;
      const rackZ=row*(layout.dy+height*pitch*sin);
      const tx=target?(target.x-w/2)*units:x;
      const tz=target?(target.y-h/2)*units:rackZ;
      const travelLane=origin?.lane ?? 0;
      mesh.position.set(mix(x,tx,spread),height/2+rest*(1-tilt)+sky*lift+travelLane*layers-rim*scale*spread,mix(rackZ,tz,spread));
      mesh.visible=(!!target || !flat || spread<1) && (hero || focus<1);
      if (!target && flat) {
        // Off-screen inventory remains in its rack slot, under the rising camera.
        mesh.position.set(x,height/2+rest,row*layout.dy);
        mesh.rotation.set(0,0,0); mesh.visible=t<.70;
        a.coverMesh.material=a.print.mistFace; a.labelMesh.material=a.print.mistSlip;
      } else {
        a.coverMesh.material=a.print.face; a.labelMesh.material=a.print.slip;
      }
      if (hero && focus>0) {
        const shot=inspectionFrame(w,h,portrait);
        const center=v((shot.x-px)*32/focal,(py-shot.y)*32/focal,-32)
          .applyQuaternion(rackOrientation).add(camera.position);
        mesh.position.lerp(center,focus);mesh.quaternion.slerp(rackOrientation.clone().multiply(inspectionTilt),focus);
        mesh.scale.setScalar(mix(1,shot.width*32/focal/width,focus));
      }
      if (t===0 && mesh.visible) {
        mesh.updateMatrixWorld();
        if(hero) anchor=project(v(half*.87,height*.37,rim).applyMatrix4(mesh.matrixWorld));
        const pts:Point[]=[];
        for(const dx of [-half,half]) for(const dy of [-height/2,height/2]) for(const dz of [-rim,rim]) {
          pts.push(project(v(dx,dy,dz).applyMatrix4(mesh.matrixWorld)));
        }
        if (hero) {
          const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);
          const left=Math.min(...xs),top=Math.min(...ys),rw=Math.max(...xs)-left,rh=Math.max(...ys)-top;
          const style=stage.parentElement!.style;
          style.setProperty('--sleeve-focus',(left+rw/2)+'px '+(top+rh/2)+'px');
          style.setProperty('--sleeve-radius',Math.max(1,rw*.78)+'px '+Math.max(1,rh*.78)+'px');
        }
        if (pts.every(p=>p[0]<0)||pts.every(p=>p[1]<0)||pts.every(p=>p[0]>w)||pts.every(p=>p[1]>h)) continue;
        orders.push({hit:{column:c,row:r,occupied:true,order:0,poly:convexHull(pts)},distance:mesh.position.clone().applyMatrix4(camera.matrixWorldInverse).z});
      }
    }
    // Track the chosen sleeve from its original projection to the exact tray tile.
    // This also keeps its top edge in frame on tall, narrow displays.
    const target=flat?.targets.get(id(state.column,state.row));
    const selected=actors.get(heroKey);
    if(t>0 && t<1 && target && selected) {
      const c=selected.slotC,r=selected.slotR;
      const start=v((c-state.colAt)*layout.dx,bottom(state,c,r)+height/2+state.lift*.78,(r-state.rowAt)*layout.dy)
        .sub(rackPosition).applyQuaternion(rackOrientation.clone().invert());
      const follow=phase(t,.30,.97);
      const desiredX=mix(cx+rackF*start.x/-start.z,target.x,follow);
      const desiredY=mix(cy-rackF*start.y/-start.z,target.y,follow)-h*.025*Math.sin(Math.PI*t);
      const actual=project(selected.mesh.position.clone());
      const depth=-selected.mesh.position.clone().applyMatrix4(camera.matrixWorldInverse).z;
      camera.position.add(v((actual[0]-desiredX)*depth/focal,(desiredY-actual[1])*depth/focal,0)
        .applyQuaternion(camera.quaternion));
      camera.updateMatrixWorld();
    }
    batchRack(heroKey,!flat && focus<1);
    if(flat) {stockPose=undefined;}
    if(stock.visible) {
      const pickable=!flat && !state.reveal;
      if(flat || !sameRackPose(stockPose,state) || (pickable && !stockPicks)) {
        stockPicks=pickable?[]:undefined;
        populateStock(state,stockPicks);
        stockPose=flat?undefined:state;
      }
      if(pickable && stockPicks) orders.push(...stockPicks);
    }
    orders.sort((a,b)=>a.distance-b.distance).forEach(({hit},i)=>{hit.order=i;hits.push(hit);});
    gl.setScissorTest(false); gl.clear();
    if (flat && t>.95) {
      const crop=phase(t,.95,1), clip=flat.clip;
      const left=Math.max(0,clip.x)*crop,top=Math.max(0,clip.y)*crop;
      const right=mix(w,Math.min(w,clip.right),crop),base=mix(h,Math.min(h,clip.bottom),crop);
      gl.setScissor(left,h-base,Math.max(0,right-left),Math.max(0,base-top));gl.setScissorTest(true);
    }
    renderScene();
    if(!moving && !flat){scheduleWarmup();scheduleBufferRelease();}
    return {hits,anchor,portrait,transfer:undefined};
  }
  function measure(root:HTMLElement,scroller:HTMLElement) {
    const base=stage.getBoundingClientRect(), clip=scroller.getBoundingClientRect();
    const targets=new Map<string,Target>();
    for (const tile of root.querySelectorAll<HTMLElement>('.flat-case')) {
      const rect=tile.getBoundingClientRect();
      if (!rect.width || rect.bottom<clip.top-100 || rect.top>clip.bottom+100) continue;
      const caseWidth=Math.min(rect.width,rect.height*width/height);
      const unit=caseWidth/width,faceWidth=(width-.055)*unit,faceHeight=(height-.055)*unit;
      // Register the poster to the actual printed window of the landed case.
      tile.style.setProperty('--art-x',(rect.width/2+faceWidth*(328/925.5-.5))+'px');
      tile.style.setProperty('--art-y',(rect.height/2+faceHeight*(91/722-.5))+'px');
      tile.style.setProperty('--art-w',(faceWidth*542/925.5)+'px');
      tile.style.setProperty('--art-h',(faceHeight*542/722)+'px');
      targets.set(id(+tile.dataset.column!,+tile.dataset.row!),{x:rect.x-base.x+rect.width/2,y:rect.y-base.y+rect.height/2,
        width:caseWidth,image:tile.querySelector<HTMLImageElement>('.flat-cover img')});
    }
    return {targets,origins:new Map<string,FlatOrigin>(),clip:new DOMRect(clip.x-base.x,clip.y-base.y,clip.width,clip.height)};
  }
  function assignLanes(state:RoomState,flat:FlatLayout) {
    const sw=stage.clientWidth,sh=stage.clientHeight;
    const units=(sw<=740 && (sh>=sw || sh>650)?9:15)/sw;
    const pitches=new Map<number,number>();
    let separation=depth+.035;
    const routes=Array.from(flat.targets,([key,tile])=>{
      const [c,r]=key.split('/').map(Number),scale=tile.width*units/width;
      const hero=c===state.column && r===state.row;
      const slotC=hero?focusColumn(state):nearest(c,state.colAt,state.columns.length);
      const slotR=hero?focusRow(state):nearest(r,state.rowAt,state.columns[c].albums.length);
      const origin={c,slotC,slotR,tile,lane:0};
      flat.origins.set(id(slotC,slotR),origin);
      pitches.set(c,Math.max(pitches.get(c)||0,Math.min(1,scale)));
      separation=Math.max(separation,depth*scale+.035);
      return {origin,hero,scale};
    });
    type Bounds={left:number;right:number;near:number;far:number};
    const lanes:Bounds[][]=[];
    // A lane can be reused when two sleeves' swept footprints never meet.
    // Keep the focus sleeve on the reference plane and fly crossing paths above it.
    routes.sort((a,b)=>Number(b.hero)-Number(a.hero));
    for (const {origin,scale} of routes) {
      const {c,slotC,slotR,tile}=origin;
      const x=(slotC-state.colAt)*layout.dx;
      const z=(slotR-state.rowAt)*(layout.dy+height*pitches.get(c)!);
      const tx=(tile.x-sw/2)*units,tz=(tile.y-sh/2)*units,initial=Math.min(1,scale);
      const b={left:Math.min(x-half*initial,tx-half*scale),right:Math.max(x+half*initial,tx+half*scale),
        near:Math.min(z-height/2*initial,tz-height/2*scale),far:Math.max(z+height/2*initial,tz+height/2*scale)};
      let index=lanes.findIndex(group=>group.every(a=>a.right<b.left||b.right<a.left||a.far<b.near||b.far<a.near));
      if(index<0) {index=lanes.length;lanes.push([]);}
      lanes[index].push(b);origin.lane=index*separation;
    }
  }
  return {
    prepareRestingRack(state:RoomState,covers?:Map<ShelfAlbum,HTMLImageElement>) {
      if (disposed || restingProgramsQueued || rackDrawn) return;
      ensure(state,undefined,covers);
      // Queue linking before the first draw. Textures and layout can be prepared
      // while the driver works on variants that the first frame doesn't need.
      try {
        gl.compile(scene,camera);
        gl.initTexture(environment.texture);
        for (const {slip,face} of prints.values()) {
          if (slip.map) gl.initTexture(slip.map);
          if (face.map) gl.initTexture(face.map);
        }
      } catch { /* The first draw can initialize any remaining resources on demand. */ }
      restingProgramsQueued=true;
    },
    draw(_w:number,_h:number,state:RoomState) {lastRack=state;return paint(state,0);},
    travel(state:RoomState,root:HTMLElement,scroll:HTMLElement,out:boolean,view:HTMLElement,done:()=>void) {
      const from=out && lastRack?.columns===state.columns && lastRack.column===state.column && lastRack.row===state.row?lastRack:state;
      const flat=measure(root,scroll);
      assignLanes(from,flat);
      let t=out?0:1,dir=out?1:-1,raf=0,prev=performance.now();
      view.classList.add('solid-flight');
      function render(){
        view.style.setProperty('--edge-veil',String(1-phase(t,0,.15)));
        view.style.setProperty('--rack-ink',String(1-phase(t,.02,.19)));
        view.style.setProperty('--poster-visible',String(phase(t,.78,.82)));
        view.style.setProperty('--open-art',String(phase(t,.80,1)));
        view.style.setProperty('--room-opacity',String(1-phase(t,.80,.98)));
        view.style.setProperty('--tray-ink',String(phase(t,.88,1)));
        paint(from,Math.min(1,t/.80),flat);
      }
      function tick(now:number) {
        t=clamp(t+dir*Math.max(0,now-prev)/1720);prev=now;render();
        if(t===(dir>0?1:0)) done(); else raf=requestAnimationFrame(tick);
      }
      render();prev=performance.now();raf=requestAnimationFrame(tick);
      return {reverseTo(flat:boolean){dir=flat?1:-1;},dispose(){
        cancelAnimationFrame(raf);view.classList.remove('solid-flight');
        for (const key of ['--edge-veil','--rack-ink','--tray-ink','--poster-visible','--open-art','--room-opacity']) view.style.removeProperty(key);
      }};
    },
    pause() {
      discardStill();
      if(idle){window.cancelIdleCallback(idle);idle=0;}
      if (active) {
        for (const {face} of prints.values()) if (face.map!==emptyCover) face.map?.dispose();
      }
      active=false;lastRack=stockPose=undefined;stockPicks=undefined;
      rackDrawn=false;
      // Keep the fitted CPU images for the return trip. Drop slots used only by the flight.
      if (inventory && inventoryFlat) ensure(inventory);
    },
    dispose() {
      disposed=true;this.pause();cancelAnimationFrame(textureFrame);
      for(const actor of actors.values()) release(actor);
      actors.clear(); prunePrints(); inventory=undefined;
      visibleNeighbours.length=0;
      releaseBatch(shells);releaseBatch(spines);releaseBatch(fronts);engravedFront.dispose();
      canvas.removeEventListener('webglcontextrestored',restored);
      body.dispose();front.dispose();artworkPlane.dispose();labelPlane.dispose();shell.dispose();blank.dispose();
      rimGeometry.dispose();spineMaterial.dispose();
      stock.geometry.dispose();stock.dispose();molding?.dispose();engraving.dispose();stockPrint.dispose();stockFaces.dispose();
      environment.dispose();emptyCover.dispose();
      surface.dispose();surfaceMap.dispose();tabletop.geometry.dispose();mat.dispose();
      gl.dispose();
      // This canvas will never be reused. Release its driver allocations now.
      gl.forceContextLoss();
      canvas.remove();
    }
  };
}
export type SolidShelf=NonNullable<ReturnType<typeof createSolidShelf>>;
