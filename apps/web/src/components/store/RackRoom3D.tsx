'use client';

/**
 * Rack 1 as a real 3D store room (three.js, loaded only on the store pages):
 * maroon steel racks with plywood shelf decks along the back wall (boxes 04–09) and both side
 * walls (01–03 left, 10–12 right), teal walls with wood panelling above, a concrete floor, and the
 * bags lying on the shelves as soft hermetic bags in their product colour.
 * Drag to look around, pinch/scroll to zoom, tap a box to choose it.
 * Falls back to the flat drawing (Rack3D) when the device has no WebGL.
 */
import { useEffect, useRef, useState } from 'react';
import Rack3D, { RackBox } from './Rack3D';
import { PRODUCT_COLOR } from './colors';

type Three = typeof import('three');

// room geometry, metres
const BAY = 1.5; // width of one front box
const DEPTH = 0.62; // shelf depth
const SIDE = 1.9; // length of a side box
const DECKS = [0.16, 0.92, 1.68]; // shelf deck heights, bottom shelf first
const TOP = 1.7; // the posts end at the top shelf: the top shelf is open, bags lie on it
const LEVEL_H = 0.76; // space for bags above each deck
const BAG = { l: 0.68, w: 0.46, h: 0.2 }; // a 50 kg hermetic bag lying flat
const MAX_BAGS = 6;

interface Props {
  title?: string;
  boxes: RackBox[];
  levels?: number;
  selectedId?: string | null;
  onBox?: (b: RackBox) => void;
  dimIds?: Set<string>;
  height?: string;
  /** no title, hint or reset button drawn over the room (the page draws its own) */
  bare?: boolean;
  /** change this number to put the camera back */
  resetKey?: number;
}

function webglOk() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

/** deterministic little random, so bags don't jump around between renders */
function rnd(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

// ---------- canvas textures ----------
function canvasTex(T: Three, w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat?: [number, number]) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) {
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  return t;
}

function bagTexture(T: Three, color: string) {
  // a clear hermetic bag full of beans: product colour, bean speckle, green leaf print, a tag
  return canvasTex(T, 256, 128, (g) => {
    g.fillStyle = color;
    g.fillRect(0, 0, 256, 128);
    const r = rnd(color);
    for (let i = 0; i < 1400; i++) {
      const x = r() * 256, y = r() * 128;
      g.fillStyle = r() > 0.5 ? 'rgba(40,25,10,0.28)' : 'rgba(255,255,255,0.22)';
      g.beginPath();
      g.ellipse(x, y, 2.6, 1.7, r() * Math.PI, 0, Math.PI * 2);
      g.fill();
    }
    for (let i = 0; i < 26; i++) {
      const x = r() * 256, y = r() * 128;
      g.fillStyle = 'rgba(46,139,87,0.55)';
      g.beginPath();
      g.ellipse(x, y, 7, 3.5, r() * Math.PI, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = 'rgba(255,255,255,0.9)';
    g.fillRect(150, 40, 44, 30);
    g.fillStyle = '#c8453b';
    g.fillRect(150, 40, 44, 7);
  });
}

// ---------- the scene ----------
export default function RackRoom3D({ title, boxes, levels = 3, selectedId, onBox, dimIds, height = 'h-[min(70vh,560px)]', bare, resetKey }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const api = useRef<{ update: (p: Props) => void; reset: () => void } | null>(null);
  const [mode, setMode] = useState<'loading' | '3d' | 'flat'>('loading');
  const props = { title, boxes, levels, selectedId, onBox, dimIds };
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    if (!webglOk()) {
      setMode('flat');
      return;
    }
    let disposed = false;
    let cleanup = () => {};
    (async () => {
      const T = await import('three');
      const { OrbitControls } = await import('three/examples/jsm/controls/OrbitControls.js');
      if (disposed || !host.current) return;
      const el = host.current;

      const renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = T.PCFSoftShadowMap;
      renderer.outputColorSpace = T.SRGBColorSpace;
      renderer.toneMapping = T.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      el.appendChild(renderer.domElement);
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.touchAction = 'none';

      const scene = new T.Scene();
      scene.background = new T.Color('#2c2a27');
      const camera = new T.PerspectiveCamera(46, 1, 0.1, 50);
      const HOME = { pos: new T.Vector3(0, 1.75, 5.6), target: new T.Vector3(0, 1.2, 0.4) };
      camera.position.copy(HOME.pos);

      // light: ceiling tube + window daylight + soft fill
      scene.add(new T.HemisphereLight('#fff6e8', '#3a3530', 0.9));
      const sun = new T.DirectionalLight('#fff1dc', 1.7);
      sun.position.set(2.5, 4.5, 4);
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -1, near: 0.5, far: 14 });
      sun.shadow.bias = -0.0008;
      sun.shadow.normalBias = 0.02;
      scene.add(sun);
      const tube = new T.PointLight('#fffaf0', 6, 9, 1.6);
      tube.position.set(0, 2.9, 1.6);
      scene.add(tube);

      // ---- room ----
      const W2 = BAY + DEPTH; // half width of the room at the walls
      const floorTex = canvasTex(T, 256, 256, (g) => {
        g.fillStyle = '#6d6a64';
        g.fillRect(0, 0, 256, 256);
        const r = rnd('floor');
        for (let i = 0; i < 4000; i++) {
          g.fillStyle = `rgba(${r() > 0.5 ? '255,255,255' : '0,0,0'},${r() * 0.07})`;
          g.fillRect(r() * 256, r() * 256, 2, 2);
        }
      }, [4, 4]);
      const floor = new T.Mesh(new T.PlaneGeometry(W2 * 2, 6), new T.MeshStandardMaterial({ map: floorTex, roughness: 0.95 }));
      floor.rotation.x = -Math.PI / 2;
      floor.position.set(0, 0, 3);
      floor.receiveShadow = true;
      scene.add(floor);

      // walls: teal plaster below, wood panelling above (like the store)
      const wallTex = canvasTex(T, 512, 512, (g) => {
        const split = 512 * 0.42;
        g.fillStyle = '#6b2f24';
        g.fillRect(0, 0, 512, split);
        for (let x = 0; x < 512; x += 64) {
          g.fillStyle = 'rgba(0,0,0,0.22)';
          g.fillRect(x, 0, 3, split);
          g.fillStyle = 'rgba(255,255,255,0.05)';
          g.fillRect(x + 3, 0, 2, split);
        }
        g.fillStyle = '#4a1d16';
        g.fillRect(0, split - 10, 512, 10);
        g.fillStyle = '#48b0a2';
        g.fillRect(0, split, 512, 512 - split);
        const r = rnd('wall');
        for (let i = 0; i < 2500; i++) {
          g.fillStyle = `rgba(${r() > 0.5 ? '255,255,255' : '0,40,40'},${r() * 0.05})`;
          g.fillRect(r() * 512, split + r() * (512 - split), 3, 3);
        }
      });
      const wallMat = new T.MeshStandardMaterial({ map: wallTex, roughness: 0.9 });
      const WALL_H = 3.1;
      const back = new T.Mesh(new T.PlaneGeometry(W2 * 2, WALL_H), wallMat);
      back.position.set(0, WALL_H / 2, 0);
      back.receiveShadow = true;
      scene.add(back);
      for (const s of [-1, 1]) {
        const w = new T.Mesh(new T.PlaneGeometry(4.2, WALL_H), wallMat);
        w.rotation.y = -s * Math.PI / 2;
        w.position.set(s * W2, WALL_H / 2, 2.1);
        w.receiveShadow = true;
        scene.add(w);
      }

      const ceiling = new T.Mesh(new T.PlaneGeometry(W2 * 2, 6), new T.MeshStandardMaterial({ color: '#e8e2d6', roughness: 1 }));
      ceiling.rotation.x = Math.PI / 2;
      ceiling.position.set(0, WALL_H, 3);
      scene.add(ceiling);
      // the tube light on the ceiling
      const tubeMesh = new T.Mesh(new T.BoxGeometry(1.2, 0.04, 0.06), new T.MeshBasicMaterial({ color: '#fffdf5' }));
      tubeMesh.position.set(0, WALL_H - 0.03, 1.6);
      scene.add(tubeMesh);

      // the Ximalaya sign on the wood panelling above the back rack
      new T.TextureLoader().load(`${window.location.origin}/brand/ximalaya-logo.png`, (tex) => {
        if (disposed) return;
        tex.colorSpace = T.SRGBColorSpace;
        tex.anisotropy = 8;
        const img = tex.image as { width: number; height: number };
        const w = 1.7, h = (w * img.height) / img.width;
        const sign = new T.Mesh(
          new T.PlaneGeometry(w, h),
          new T.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.35, metalness: 0.3, emissive: '#3a2608', emissiveMap: tex, emissiveIntensity: 0.6 }),
        );
        sign.position.set(0, 2.42, 0.012);
        scene.add(sign);
        render();
      });

      // ---- racks ----
      const steel = new T.MeshStandardMaterial({ color: '#5b1d1b', roughness: 0.45, metalness: 0.55 });
      const deckTex = canvasTex(T, 256, 64, (g) => {
        g.fillStyle = '#5a3a26';
        g.fillRect(0, 0, 256, 64);
        const r = rnd('deck');
        for (let i = 0; i < 60; i++) {
          g.strokeStyle = `rgba(${r() > 0.5 ? '255,220,180' : '30,15,5'},${0.05 + r() * 0.08})`;
          g.beginPath();
          const y = r() * 64;
          g.moveTo(0, y);
          g.bezierCurveTo(80, y + r() * 6 - 3, 170, y + r() * 6 - 3, 256, y);
          g.stroke();
        }
      });
      const deckMat = new T.MeshStandardMaterial({ map: deckTex, roughness: 0.8 });
      const boltMat = new T.MeshStandardMaterial({ color: '#d8d2c8', metalness: 0.8, roughness: 0.3 });
      const rack = new T.Group();
      scene.add(rack);
      const add = (geo: import('three').BufferGeometry, mat: import('three').Material, x: number, y: number, z: number) => {
        const m = new T.Mesh(geo, mat);
        m.position.set(x, y, z);
        m.castShadow = true;
        m.receiveShadow = true;
        rack.add(m);
        return m;
      };
      const POST = 0.045;
      const postGeo = new T.BoxGeometry(POST, TOP, POST);
      // a straight run of rack: from (x0,z0) to (x1,z1), shelf depth towards the room
      function run(x0: number, z0: number, x1: number, z1: number, posts: number[], inward: [number, number]) {
        const len = Math.hypot(x1 - x0, z1 - z0);
        const ang = Math.atan2(-(z1 - z0), x1 - x0);
        const [ix, iz] = inward;
        // posts, front and back
        posts.forEach((t) => {
          const px = x0 + (x1 - x0) * t, pz = z0 + (z1 - z0) * t;
          for (const d of [0.02, DEPTH - 0.02]) add(postGeo, steel, px + ix * d, TOP / 2, pz + iz * d);
        });
        // decks and beams at each level, plus the top frame
        DECKS.forEach((y, li) => {
          const cx = (x0 + x1) / 2 + (ix * DEPTH) / 2, cz = (z0 + z1) / 2 + (iz * DEPTH) / 2;
          if (li < DECKS.length) {
            const deck = add(new T.BoxGeometry(len, 0.022, DEPTH - 0.02), deckMat, cx, y - 0.011, cz);
            deck.rotation.y = ang;
          }
          for (const d of [0.02, DEPTH - 0.02]) {
            const beam = add(new T.BoxGeometry(len, 0.05, 0.03), steel, (x0 + x1) / 2 + ix * d, y - 0.03, (z0 + z1) / 2 + iz * d);
            beam.rotation.y = ang;
          }
          // bolts on the front beam at each post
          posts.forEach((t) => {
            for (const off of [-0.06, 0.06]) {
              const tt = Math.min(1, Math.max(0, t + off / len));
              const b = add(new T.SphereGeometry(0.009, 8, 6), boltMat, x0 + (x1 - x0) * tt + ix * (DEPTH + 0.002), y - 0.03, z0 + (z1 - z0) * tt + iz * (DEPTH + 0.002));
              b.castShadow = false;
            }
          });
        });
      }
      run(-BAY, 0, BAY, 0, [0, 0.5, 1], [0, 1]); // back wall, shelves come towards the room
      run(-W2, 0, -W2, SIDE + DEPTH, [0, 0.33, 1], [1, 0]); // left wall
      run(W2, 0, W2, SIDE + DEPTH, [0, 0.33, 1], [-1, 0]); // right wall

      // ---- boxes: bags, hit volumes, highlights ----
      const bagMatCache = new Map<string, InstanceType<Three['MeshStandardMaterial']>>();
      const bagMat = (color: string) => {
        if (!bagMatCache.has(color))
          bagMatCache.set(color, new T.MeshStandardMaterial({ map: bagTexture(T, color), roughness: 0.42, metalness: 0.0 }));
        return bagMatCache.get(color)!;
      };
      // a soft pillow: a subdivided box puffed in the middle
      const bagGeo = (() => {
        const g = new T.BoxGeometry(BAG.l, BAG.h, BAG.w, 14, 4, 10);
        const p = g.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i) / (BAG.l / 2), y = p.getY(i) / (BAG.h / 2), z = p.getZ(i) / (BAG.w / 2);
          const puff = (1 - x * x) * (1 - z * z);
          p.setY(i, p.getY(i) * (0.35 + 0.75 * puff));
          p.setX(i, p.getX(i) * (1 - 0.06 * y * y));
          p.setZ(i, p.getZ(i) * (1 - 0.1 * y * y));
        }
        g.computeVertexNormals();
        return g;
      })();

      /** box volume in world space: centre, size, rotation, and which way "along" runs */
      function volume(b: RackBox) {
        const y0 = DECKS[b.level - 1] ?? DECKS[0];
        const y1 = DECKS[b.level] ?? y0 + LEVEL_H;
        const h = y1 - y0 - 0.05;
        if (b.face === 'FRONT_A' || b.face === 'FRONT_B') {
          const cx = b.face === 'FRONT_A' ? -BAY / 2 : BAY / 2;
          return { c: new T.Vector3(cx, y0 + h / 2, DEPTH / 2), size: new T.Vector3(BAY - 0.06, h, DEPTH - 0.04), along: 'x' as const, y0, label: new T.Vector3(cx - BAY / 2 + 0.08, y0 - 0.02, DEPTH + 0.02) };
        }
        const s = b.face === 'LEFT' ? -1 : 1;
        const cz = DEPTH + SIDE / 2;
        return {
          c: new T.Vector3(s * (W2 - DEPTH / 2), y0 + h / 2, cz),
          size: new T.Vector3(DEPTH - 0.04, h, SIDE - 0.06),
          along: 'z' as const,
          y0,
          label: new T.Vector3(s * (W2 - DEPTH - 0.02), y0 - 0.02, DEPTH + SIDE - 0.12),
        };
      }

      const dyn = new T.Group();
      scene.add(dyn);
      const hit: InstanceType<Three['Mesh']>[] = [];
      const labelEls = new Map<string, { el: HTMLDivElement; at: InstanceType<Three['Vector3']> }>();
      const selMat = new T.LineBasicMaterial({ color: '#efc45f' });
      const hoverMat = new T.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.7 });
      const glowMat = new T.MeshBasicMaterial({ color: '#efc45f', transparent: true, opacity: 0.12, depthWrite: false });
      const overMat = new T.MeshBasicMaterial({ color: '#e46a5e', transparent: true, opacity: 0.22, depthWrite: false });
      const dimMat = new T.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.55, depthWrite: false });
      let hoverId: string | null = null;
      let hoverLines: InstanceType<Three['LineSegments']> | null = null;

      function build(p: Props) {
        dyn.clear();
        hit.length = 0;
        const L = labels.current!;
        L.innerHTML = '';
        labelEls.clear();
        p.boxes.forEach((b) => {
          const v = volume(b);
          const cap = b.capacity || 240;
          // bags
          const count = b.kg > 0 ? (b.bags && b.bags > 0 ? b.bags : Math.max(1, Math.ceil(b.kg / 50))) : 0;
          const n = Math.min(MAX_BAGS, count);
          const colors: string[] = [];
          let acc = 0;
          b.products.forEach((x) => {
            acc += x.kg;
            while (colors.length < Math.round((acc / Math.max(b.kg, 0.001)) * n)) colors.push(PRODUCT_COLOR[x.product] ?? '#aaa');
          });
          while (colors.length < n) colors.push(PRODUCT_COLOR[b.products[b.products.length - 1]?.product] ?? '#aaa');
          const r = rnd(b.code);
          const perLayer = 2;
          colors.forEach((col, i) => {
            const layer = Math.floor(i / perLayer);
            const k = i % perLayer;
            const bag = new T.Mesh(bagGeo, bagMat(col));
            const span = v.along === 'x' ? v.size.x : v.size.z;
            const off = (k - (perLayer - 1) / 2) * (span / perLayer) + (layer % 2 ? 0.05 : -0.03) + (r() - 0.5) * 0.06;
            const y = v.y0 + BAG.h * 0.36 + layer * BAG.h * 0.72;
            if (v.along === 'x') bag.position.set(v.c.x + off, y, v.c.z + (r() - 0.5) * 0.05);
            else {
              bag.position.set(v.c.x + (r() - 0.5) * 0.05, y, v.c.z + off);
              bag.rotation.y = Math.PI / 2;
            }
            bag.rotation.y += (r() - 0.5) * 0.18;
            bag.rotation.z = (r() - 0.5) * 0.05;
            bag.castShadow = true;
            bag.receiveShadow = true;
            dyn.add(bag);
          });
          // hit volume (invisible), states
          const vol = new T.Mesh(new T.BoxGeometry(v.size.x, v.size.y, v.size.z), new T.MeshBasicMaterial({ visible: false }));
          vol.position.copy(v.c);
          vol.userData.box = b;
          dyn.add(vol);
          hit.push(vol);
          if (b.kg > cap + 0.001) {
            const o = new T.Mesh(new T.BoxGeometry(v.size.x, v.size.y, v.size.z), overMat);
            o.position.copy(v.c);
            dyn.add(o);
          }
          if (p.dimIds?.has(b.id)) {
            const o = new T.Mesh(new T.BoxGeometry(v.size.x + 0.01, v.size.y, v.size.z + 0.01), dimMat);
            o.position.copy(v.c);
            dyn.add(o);
          }
          if (p.selectedId === b.id) {
            const g = new T.BoxGeometry(v.size.x, v.size.y, v.size.z);
            const lines = new T.LineSegments(new T.EdgesGeometry(g), selMat);
            lines.position.copy(v.c);
            dyn.add(lines);
            const glow = new T.Mesh(g, glowMat);
            glow.position.copy(v.c);
            dyn.add(glow);
          }
          // label
          const el = document.createElement('div');
          el.className = 'xi-rack-label';
          const sel = p.selectedId === b.id;
          const flag = b.flag === 'REDRY' ? '#e46a5e' : b.flag === 'WATCH' ? '#e08a3c' : b.flag === 'DUE' ? '#8f8a82' : '';
          el.innerHTML = `<b style="color:${sel ? '#efc45f' : '#fff'}">${b.code.replace(/^RAC-/, '')}</b><span style="color:${b.kg > cap ? '#ffb3aa' : '#d9d4cb'}">${Math.round(b.kg)}/${Math.round(cap)}</span>${
            count > MAX_BAGS ? `<span style="color:#efc45f">+${count - MAX_BAGS}</span>` : ''
          }${flag ? `<i style="background:${flag}"></i>` : ''}`;
          el.title = `${b.code}: ${Math.round(b.kg)} of ${Math.round(cap)} kg${b.bags ? ` · ${b.bags} bags` : ''}`;
          L.appendChild(el);
          labelEls.set(b.id, { el, at: v.label });
        });
        render();
      }

      // ---- interaction ----
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.copy(HOME.target);
      controls.enablePan = false;
      controls.enableDamping = true;
      controls.dampingFactor = 0.12;
      controls.minDistance = 2.4;
      controls.maxDistance = 7.5;
      controls.minPolarAngle = Math.PI * 0.3;
      controls.maxPolarAngle = Math.PI * 0.53;
      controls.minAzimuthAngle = -0.75;
      controls.maxAzimuthAngle = 0.75;
      controls.update();

      const ray = new T.Raycaster();
      const ndc = new T.Vector2();
      const pick = (e: PointerEvent) => {
        const r = renderer.domElement.getBoundingClientRect();
        ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
        ray.setFromCamera(ndc, camera);
        const h = ray.intersectObjects(hit, false)[0];
        return h ? (h.object.userData.box as RackBox) : null;
      };
      let down: { x: number; y: number } | null = null;
      const onDown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY });
      const onUp = (e: PointerEvent) => {
        if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) {
          const b = pick(e);
          if (b) latest.current.onBox?.(b);
        }
        down = null;
      };
      const onMove = (e: PointerEvent) => {
        if (e.pointerType !== 'mouse' || down) return;
        const b = pick(e);
        const id = b?.id ?? null;
        renderer.domElement.style.cursor = b && latest.current.onBox ? 'pointer' : 'grab';
        if (id === hoverId) return;
        hoverId = id;
        if (hoverLines) scene.remove(hoverLines);
        hoverLines = null;
        if (b) {
          const v = volume(b);
          hoverLines = new T.LineSegments(new T.EdgesGeometry(new T.BoxGeometry(v.size.x + 0.01, v.size.y + 0.01, v.size.z + 0.01)), hoverMat);
          hoverLines.position.copy(v.c);
          scene.add(hoverLines);
        }
        render();
      };
      renderer.domElement.addEventListener('pointerdown', onDown);
      renderer.domElement.addEventListener('pointerup', onUp);
      renderer.domElement.addEventListener('pointermove', onMove);

      // ---- render on demand ----
      const tmp = new T.Vector3();
      let frame = 0;
      function place() {
        const w = el.clientWidth, h = el.clientHeight;
        labelEls.forEach(({ el: d, at }) => {
          tmp.copy(at).project(camera);
          const vis = tmp.z < 1 && tmp.x > -1.1 && tmp.x < 1.1 && tmp.y > -1.1 && tmp.y < 1.1;
          d.style.display = vis ? '' : 'none';
          d.style.transform = `translate(${((tmp.x + 1) / 2) * w}px, ${((1 - tmp.y) / 2) * h}px)`;
        });
      }
      function render() {
        renderer.render(scene, camera);
        place();
      }
      function loop() {
        frame = 0;
        if (controls.update()) {
          render();
          frame = requestAnimationFrame(loop);
        } else render();
      }
      controls.addEventListener('change', () => {
        if (!frame) frame = requestAnimationFrame(loop);
      });
      controls.addEventListener('start', () => {
        if (!frame) frame = requestAnimationFrame(loop);
      });
      const resize = () => {
        const w = el.clientWidth, h = el.clientHeight;
        if (!w || !h) return;
        renderer.setSize(w, h, false);
        renderer.domElement.style.width = w + 'px';
        renderer.domElement.style.height = h + 'px';
        camera.aspect = w / h;
        // on narrow screens step back so the whole rack stays in view
        camera.fov = w / h < 1.2 ? 58 : 46;
        camera.updateProjectionMatrix();
        render();
      };
      const ro = new ResizeObserver(resize);
      ro.observe(el);
      resize();

      api.current = {
        update: (p) => build(p),
        reset: () => {
          camera.position.copy(HOME.pos);
          controls.target.copy(HOME.target);
          controls.update();
          render();
        },
      };
      build(latest.current);
      setMode('3d');

      cleanup = () => {
        cancelAnimationFrame(frame);
        ro.disconnect();
        controls.dispose();
        renderer.domElement.removeEventListener('pointerdown', onDown);
        renderer.domElement.removeEventListener('pointerup', onUp);
        renderer.domElement.removeEventListener('pointermove', onMove);
        scene.traverse((o) => {
          const m = o as unknown as { geometry?: { dispose(): void }; material?: { dispose(): void; map?: { dispose(): void } } };
          m.geometry?.dispose();
          m.material?.map?.dispose();
          m.material?.dispose();
        });
        renderer.dispose();
        renderer.domElement.remove();
        api.current = null;
      };
    })().catch(() => !disposed && setMode('flat'));
    return () => {
      disposed = true;
      cleanup();
    };
  }, []);

  // rebuild the bags/highlights when the data or selection changes
  const key = JSON.stringify([boxes.map((b) => [b.id, b.kg, b.bags, b.flag, b.products]), selectedId, dimIds ? Array.from(dimIds).sort() : null]);
  useEffect(() => {
    api.current?.update(latest.current);
  }, [key, mode]);

  useEffect(() => {
    if (resetKey) api.current?.reset();
  }, [resetKey]);

  if (mode === 'flat') {
    return (
      <div className={bare ? 'grid h-full w-full place-items-center bg-[#2c2a27] p-4' : 'aspect-[8/5] w-full'}>
        <Rack3D title={title} boxes={boxes} levels={levels} selectedId={selectedId} onBox={onBox} dimIds={dimIds} />
      </div>
    );
  }
  const total = boxes.reduce((a, b) => a + b.kg, 0);
  const cap = boxes.reduce((a, b) => a + (b.capacity || 0), 0);
  return (
    <div className={`relative w-full overflow-hidden ${height}`}>
      <div ref={host} className="absolute inset-0 cursor-grab" />
      <div ref={labels} className="pointer-events-none absolute inset-0" />
      {mode === 'loading' && <div className="absolute inset-0 grid place-items-center text-sm text-night-muted">Opening the store room…</div>}
      {title && !bare && (
        <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-xl bg-[#1e1d21]/75 px-4 py-1.5 text-center backdrop-blur">
          <div className="font-serif text-base font-bold text-gold-bright">{title}</div>
          <div className="text-xs text-night-text">
            {Math.round(total)} / {Math.round(cap)} kg · {boxes.filter((b) => b.kg > 0).length} of {boxes.length} boxes in use
          </div>
        </div>
      )}
      {!bare && (
      <button
        type="button"
        onClick={() => api.current?.reset()}
        className="absolute right-3 top-3 rounded-lg bg-[#1e1d21]/70 px-2.5 py-1 text-xs text-night-text backdrop-blur hover:text-gold-bright"
      >
        Reset view
      </button>
      )}
      {!bare && (
      <div className="pointer-events-none absolute left-3 top-3 rounded-lg bg-[#1e1d21]/60 px-2.5 py-1 text-xs text-night-muted backdrop-blur">
        Drag to look around{onBox ? ' · tap a box' : ''}
      </div>
      )}
    </div>
  );
}
