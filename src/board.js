// The three.js side: pegs, board, room, lighting, camera and picking.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { PEG_STYLES, PEG_VERTEX, TO_HOLE } from './peg-styles.js';
import { boardSize, cellToPos, posToCell, sameGrid } from './scene-model.js';

const WORLD_W = 48;      // the board is always this wide in the room
const RIM = 2.6;         // frame thickness
const PAD = 4;           // light texture margin, in pegs
const LX = 4, LY = 3;    // room lights sampled from the board

// Pegs and board get their coloured light from the glow and the light texture,
// so the 12 room lights are compiled out of those two materials.
function skipPointLights(shader) {
  shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_begin>',
    THREE.ShaderChunk.lights_fragment_begin.replace(/#if \( NUM_POINT_LIGHTS > 0 \)[^\n]*/, '#if 0'));
}

function woodTexture() {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#4a2c1a'; g.fillRect(0, 0, 1024, 512);
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 1500; i++) {
    const y = rnd() * 512, a = 2 + rnd() * 5, ph = rnd() * 6;
    g.strokeStyle = rnd() < 0.6 ? `rgba(24,11,5,${0.05 + rnd() * 0.16})` : `rgba(150,92,52,${0.03 + rnd() * 0.09})`;
    g.lineWidth = 0.5 + rnd() * 1.6;
    g.beginPath();
    for (let x = 0; x <= 1024; x += 32) g.lineTo(x, y + Math.sin(x / 1024 * Math.PI * 2 + ph) * a);
    g.stroke();
  }
  for (let y = 0; y < 512; y += 128) { g.fillStyle = 'rgba(8,3,1,.75)'; g.fillRect(0, y, 1024, 2); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function roundedRect(shape, w, h, r) {
  const x = -w / 2, y = -h / 2;
  shape.moveTo(x + r, y);
  shape.lineTo(x + w - r, y); shape.quadraticCurveTo(x + w, y, x + w, y + r);
  shape.lineTo(x + w, y + h - r); shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  shape.lineTo(x + r, y + h); shape.quadraticCurveTo(x, y + h, x, y + h - r);
  shape.lineTo(x, y + r); shape.quadraticCurveTo(x, y, x + r, y);
  return shape;
}

export class Board {
  constructor(container) {
    this.container = container;
    this.style = 'glow';
    const renderer = this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    container.append(renderer.domElement);
    this.canvas = renderer.domElement;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x020204);
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(32, 1, 1, 600);
    const controls = this.controls = new OrbitControls(this.camera, this.canvas);
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.minAzimuthAngle = -1.15; controls.maxAzimuthAngle = 1.15;
    controls.minPolarAngle = 0.75; controls.maxPolarAngle = 1.68;
    controls.addEventListener('change', () => { this.dirty = true; });
    controls.addEventListener('start', () => { this.userView = true; });

    this.uniforms = {
      uGlow: { value: 1 },
      uGrid: { value: new THREE.Vector2(1, 1) },
      uHex: { value: 0 },
      uLight: { value: null },
      uLightSize: { value: new THREE.Vector2(1, 1) },
      uScale: { value: 1 },
      uHalfH: { value: 1 },
    };

    this.pivot = new THREE.Group(); // peg-spacing units, scaled to WORLD_W
    this.scene.add(this.pivot);
    this.#makeMaterials();
    this.#makeRoom();
    this.#makeOverlays();

    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.5, 0.75);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.ratio = Math.min(window.devicePixelRatio || 1, 1.75);
    this.fade = 1;
    this.slow = 0;
    this.average = 1 / 60;
    this.shadowAt = 0;
    this.glow = 1;
    this.drift = false;
    this.dirty = true;
    this.setRoom(0.35);
    new ResizeObserver(() => this.#resize()).observe(container);
    this.#resize();
  }

  #makeMaterials() {
    const u = this.uniforms;
    this.pegMaterials = {};
    for (const [id, style] of Object.entries(PEG_STYLES)) {
      const material = this.pegMaterials[id] = style.material(u), patch = material.onBeforeCompile;
      material.onBeforeCompile = s => { patch(s); skipPointLights(s); };
      // three.js tells shaders apart by the patch's source text, which is now the same for all.
      material.customProgramCacheKey = () => `peg-${id}`;
    }
    this.pegDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    this.pegDepth.onBeforeCompile = s => {
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aPeg;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>${PEG_VERTEX}`);
    };

    this.sheetMaterial = new THREE.MeshStandardMaterial({ color: 0x15151b, roughness: 0.62 });
    this.sheetMaterial.onBeforeCompile = s => {
      Object.assign(s.uniforms, u);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vBoard;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBoard = position.xy;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec2 vBoard;
          uniform vec2 uGrid, uLightSize;
          uniform float uHex, uGlow;
          uniform sampler2D uLight;
          ${TO_HOLE}`)
        .replace('#include <color_fragment>', `
          vec2 hole = toHole(vBoard);
          float hd = length(hole), aa = fwidth(vBoard.x) * 0.9;
          float inHole = 1.0 - smoothstep(0.25 - aa, 0.25 + aa, hd);
          float lip = smoothstep(0.24 - aa, 0.3, hd) * (1.0 - smoothstep(0.3, 0.38 + aa, hd));
          diffuseColor.rgb *= mix(1.0 + 0.5 * lip, 0.12, inHole);`)
        .replace('#include <normal_fragment_maps>', `
          normal = normalize(normal + vec3(hole / max(hd, 0.001), 0.0) * lip * -0.35);`)
        .replace('#include <emissivemap_fragment>', `
          vec3 spill = texture2D(uLight, vBoard / uLightSize + 0.5).rgb;
          totalEmissiveRadiance += spill * uGlow * mix(0.17 + 0.16 * lip, 0.03, inHole);`);
      skipPointLights(s);
    };
  }

  #makeRoom() {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(500, 260),
      new THREE.MeshStandardMaterial({ color: 0x3b4a45, roughness: 0.92 }));
    wall.position.set(0, 40, -16);
    wall.receiveShadow = true;

    const wood = woodTexture();
    wood.repeat.set(5, 2.4);
    const tableMaterial = new THREE.MeshStandardMaterial({ map: wood, roughness: 0.42 });
    // Glossy reflection: follow the mirrored view ray back to the board and read its light.
    tableMaterial.onBeforeCompile = s => {
      Object.assign(s.uniforms, this.uniforms);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vRoom;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoom = (modelMatrix * vec4(position, 1.0)).xyz;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vRoom;
          uniform sampler2D uLight;
          uniform vec2 uLightSize;
          uniform float uScale, uGlow, uHalfH;`)
        .replace('#include <emissivemap_fragment>', `
          vec3 ray = normalize(vRoom - cameraPosition);
          float fres = 0.05 + 0.95 * pow(1.0 - clamp(-ray.y, 0.0, 1.0), 4.0);
          ray.y = -ray.y;
          if (ray.z < -0.001 && vRoom.z > 0.0) {
            float dist = -vRoom.z / ray.z;
            vec3 hit = vRoom + ray * dist, sum = vec3(0.0);
            for (int k = -3; k <= 3; k++) {
              vec2 p = hit.xy + vec2(0.0, float(k) * (0.5 + dist * 0.07));
              float inside = (1.0 - smoothstep(uHalfH - 1.5, uHalfH + 0.5, abs(p.y))) * (1.0 - smoothstep(${(WORLD_W / 2 - 3).toFixed(1)}, ${(WORLD_W / 2 + 1).toFixed(1)}, abs(p.x)));
              sum += texture2D(uLight, p / uScale / uLightSize + 0.5).rgb * inside;
            }
            totalEmissiveRadiance += sum / 7.0 * uGlow * fres * 0.75 * (0.7 + diffuseColor.r * 2.0);
          }`);
    };
    const table = new THREE.Mesh(new THREE.PlaneGeometry(500, 116), tableMaterial);
    table.rotation.x = -Math.PI / 2;
    table.receiveShadow = true;

    this.floor = new THREE.Group();
    table.position.z = 42;
    this.floor.add(table);
    this.scene.add(wall, this.floor);

    this.key = new THREE.SpotLight(0xffe2bd, 1, 0, 0.62, 0.7, 1.4);
    this.key.position.set(-42, 58, 74);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.camera.near = 40; this.key.shadow.camera.far = 200;
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.06;
    this.key.shadow.radius = 3;
    this.scene.add(this.key, this.key.target);

    this.roomLights = [];
    for (let i = 0; i < LX * LY; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 0, 1.8);
      this.roomLights.push(l);
      this.scene.add(l);
    }
    this.frameMaterial = new THREE.MeshPhysicalMaterial({
      color: 0xa30d16, roughness: 0.32, clearcoat: 0.8, clearcoatRoughness: 0.28,
    });
  }

  #makeOverlays() {
    this.cursor = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.05, 8, 28),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthTest: false }));
    this.cursor.renderOrder = 5;
    this.cursor.visible = false;
    this.marquee = new THREE.LineLoop(new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false }));
    this.marquee.renderOrder = 6;
    this.marquee.visible = false;
    this.pivot.add(this.cursor, this.marquee);
  }

  /** Swap to another peg grid. `instant` skips the fade out and in. */
  setGrid(grid, instant) {
    if (this.grid && sameGrid(this.grid, grid)) { this.pending = null; return; }
    if (!this.grid || instant) { this.pending = null; this.#build(grid); } else this.pending = grid;
    this.dirty = true;
  }

  #build(grid) {
    this.grid = { layout: grid.layout, cols: grid.cols, rows: grid.rows };
    const n = grid.cols * grid.rows, { w, h } = boardSize(grid);
    const old = [this.pegs, this.sheet, this.frame];
    for (const m of old) if (m) { m.removeFromParent(); m.geometry.dispose(); }
    this.pegs?.dispose();
    this.lightTexture?.dispose();

    this.state = new Float32Array(n * 4);
    this.target = new Float32Array(n * 4);
    this.pegAttr = new THREE.InstancedBufferAttribute(this.state, 4).setUsage(THREE.DynamicDrawUsage);
    this.pegs = new THREE.InstancedMesh(this.#pegShape(n), this.pegMaterials[this.style], n);
    this.pegs.customDepthMaterial = this.pegDepth;
    this.pegs.castShadow = this.pegs.receiveShadow = true;
    this.pegs.frustumCulled = false;
    this.positions = new Float32Array(n * 2);
    const m = new THREE.Matrix4();
    for (let i = 0; i < n; i++) {
      const [x, y] = cellToPos(grid, i);
      this.positions[i * 2] = x; this.positions[i * 2 + 1] = y;
      this.pegs.setMatrixAt(i, m.makeTranslation(x, y, 0));
    }

    const margin = 0.6;
    this.sheet = new THREE.Mesh(new THREE.PlaneGeometry(w + margin * 2, h + margin * 2), this.sheetMaterial);
    this.sheet.receiveShadow = true;
    this.pivot.add(this.pegs, this.sheet);
    const scale = WORLD_W / (w + margin * 2);
    this.pivot.scale.setScalar(scale);
    const wh = (h + margin * 2) * scale;
    this.world = { w: WORLD_W, h: wh, scale };

    const shape = roundedRect(new THREE.Shape(), WORLD_W + RIM * 2, wh + RIM * 2, 3);
    shape.holes.push(roundedRect(new THREE.Path(), WORLD_W, wh, 0.5));
    const frameGeo = new THREE.ExtrudeGeometry(shape, {
      depth: 4, bevelEnabled: true, bevelSize: 0.55, bevelThickness: 0.55, bevelOffset: -0.55, bevelSegments: 5, curveSegments: 10,
    });
    frameGeo.translate(0, 0, -2.6);
    this.frame = new THREE.Mesh(frameGeo, this.frameMaterial);
    this.frame.castShadow = this.frame.receiveShadow = true;
    this.scene.add(this.frame);
    this.floor.position.y = -wh / 2 - RIM;

    const tw = this.tw = Math.ceil(w) + PAD * 2, th = this.th = Math.ceil(h) + PAD * 2;
    this.buf = [0, 1, 2].map(() => new Float32Array(tw * th * 3));
    this.half = new Uint16Array(tw * th * 4).fill(THREE.DataUtils.toHalfFloat(1));
    this.lightTexture = new THREE.DataTexture(this.half, tw, th, THREE.RGBAFormat, THREE.HalfFloatType);
    this.lightTexture.minFilter = this.lightTexture.magFilter = THREE.LinearFilter;
    const u = this.uniforms;
    u.uGrid.value.set(grid.cols, grid.rows);
    u.uHex.value = grid.layout === 'hex' ? 1 : 0;
    u.uLight.value = this.lightTexture;
    u.uLightSize.value.set(tw, th);
    u.uScale.value = scale;
    u.uHalfH.value = wh / 2;
    this.roomLights.forEach((l, i) => l.position.set(
      ((i % LX + 0.5) / LX - 0.5) * WORLD_W, (0.5 - (((i / LX) | 0) + 0.5) / LY) * wh, 7));

    this.cursor.visible = this.marquee.visible = false;
    this.renderer.shadowMap.needsUpdate = true;
    if (!this.userView) this.resetView();
    this.dirty = true;
  }

  #pegShape(n) {
    const geo = new THREE.LatheGeometry(PEG_STYLES[this.style].profile.map(p => new THREE.Vector2(...p)), n > 4000 ? 10 : 14);
    geo.rotateX(Math.PI / 2);
    geo.setAttribute('aPeg', this.pegAttr);
    return geo;
  }

  /** 'glow' or 'clear'. Pegs keep their colours and animation. */
  setPegStyle(style) {
    if (style === this.style) return;
    this.style = style;
    if (this.pegs) {
      this.pegs.geometry.dispose();
      this.pegs.geometry = this.#pegShape(this.pegs.count);
      this.pegs.material = this.pegMaterials[style];
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.dirty = true;
  }

  setGlow(v) { this.glow = v; this.dirty = true; }
  setRoom(v) {
    this.key.intensity = v * 900;
    this.scene.environmentIntensity = 0.02 + v * 0.45;
    this.dirty = true;
  }

  setNavigation(leftOrbits) {
    this.controls.mouseButtons = { LEFT: leftOrbits ? THREE.MOUSE.ROTATE : null, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    this.controls.touches = { ONE: leftOrbits ? THREE.TOUCH.ROTATE : null, TWO: THREE.TOUCH.DOLLY_ROTATE };
  }

  resetView() {
    this.userView = false;
    const w = WORLD_W + RIM * 2 + 5, h = (this.world?.h ?? 36) + RIM * 2 + 7;
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const d = Math.max(h / 2 / tan, w / 2 / tan / this.camera.aspect) + 2;
    this.fit = d;
    this.controls.minDistance = 14;
    this.controls.maxDistance = Math.max(170, d * 1.4);
    this.controls.target.set(0, -1, 0);
    this.camera.position.set(0, d * 0.06, d);
    this.controls.update();
    this.dirty = true;
  }

  #resize() {
    const { clientWidth: w, clientHeight: h } = this.container;
    if (!w || !h) return;
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(this.ratio);
    this.composer.setSize(w, h);
    this.bloom.setSize(w * this.ratio / 2, h * this.ratio / 2); // blurred anyway, so half size is enough
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (!this.userView) this.resetView();
    this.dirty = true;
  }

  /** A square picture of the board from the front, as a canvas. */
  snapshot(size) {
    const { camera, controls, ratio, userView, bloom } = this, view = camera.position.clone(), aim = controls.target.clone();
    const out = Object.assign(document.createElement('canvas'), { width: size, height: size });
    const { cursor, marquee } = this, shown = [cursor.visible, marquee.visible];
    cursor.visible = marquee.visible = false;
    this.renderer.setPixelRatio(1); this.renderer.setSize(size, size, false);
    this.composer.setPixelRatio(1); this.composer.setSize(size, size);
    bloom.setSize(size / 2, size / 2);
    camera.aspect = 1; camera.updateProjectionMatrix();
    this.resetView();
    this.composer.render(0);
    // Copied in the same task, before the browser clears the drawing buffer.
    out.getContext('2d').drawImage(this.canvas, 0, 0);
    [cursor.visible, marquee.visible] = shown;
    this.ratio = ratio;
    this.#resize();
    this.userView = userView;
    camera.position.copy(view); controls.target.copy(aim); controls.update();
    this.dirty = true;
    return out;
  }

  #ray(clientX, clientY) {
    const b = this.canvas.getBoundingClientRect();
    const ray = this.caster ??= new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((clientX - b.left) / b.width) * 2 - 1, 1 - ((clientY - b.top) / b.height) * 2), this.camera);
    const s = this.world.scale;
    const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -PEG_STYLES[this.style].aim * s), new THREE.Vector3());
    return hit && [hit.x / s, hit.y / s];
  }
  /** Board position under a screen point, or null. */
  pointAt(x, y) { return this.#ray(x, y); }
  cellAt(x, y) { const p = this.#ray(x, y); return p ? posToCell(this.grid, p[0], p[1]) : -1; }
  /** Screen point for a cell; the inverse of cellAt. */
  screenOf(i) {
    const [x, y] = cellToPos(this.grid, i), s = this.world.scale;
    const v = new THREE.Vector3(x * s, y * s, PEG_STYLES[this.style].aim * s).project(this.camera);
    const b = this.canvas.getBoundingClientRect();
    return [b.left + (v.x + 1) / 2 * b.width, b.top + (1 - v.y) / 2 * b.height];
  }

  setCursor(i) {
    this.cursor.visible = i >= 0;
    if (i >= 0) { const [x, y] = cellToPos(this.grid, i); this.cursor.position.set(x, y, PEG_STYLES[this.style].aim + 0.35); }
    this.dirty = true;
  }
  /** rect: { x0, y0, x1, y1 } in board units, or null. */
  setMarquee(rect) {
    this.marquee.visible = !!rect;
    if (rect) {
      const { x0, y0, x1, y1 } = rect;
      this.marquee.geometry.setFromPoints([[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(p => new THREE.Vector3(...p, PEG_STYLES[this.style].aim + 0.4)));
    }
    this.dirty = true;
  }

  #lightField() {
    const { tw, th, state, positions } = this, [src, a, b] = this.buf;
    src.fill(0);
    const sums = new Float32Array(LX * LY * 3), { w, h } = boardSize(this.grid);
    for (let i = 0, o = 0, p = 0; o < state.length; i++, o += 4, p += 2) {
      if (state[o + 3] < 0.02) continue;
      const x = positions[p], y = positions[p + 1];
      const fx = x + tw / 2 - 0.5, fy = y + th / 2 - 0.5, x0 = Math.floor(fx), y0 = Math.floor(fy);
      const ax = fx - x0, ay = fy - y0;
      const cell = Math.min(LX - 1, ((x / w + 0.5) * LX) | 0) + LX * Math.min(LY - 1, ((0.5 - y / h) * LY) | 0);
      for (let k = 0; k < 3; k++) {
        const v = state[o + k], at = (y0 * tw + x0) * 3 + k;
        src[at] += v * (1 - ax) * (1 - ay); src[at + 3] += v * ax * (1 - ay);
        src[at + tw * 3] += v * (1 - ax) * ay; src[at + tw * 3 + 3] += v * ax * ay;
        sums[cell * 3 + k] += v;
      }
    }
    const narrow = [0.44, 0.24, 0.04], wide = [0.16, 0.14, 0.11, 0.075, 0.045, 0.03, 0.02];
    const blur = (from, to, kernel, step, limit) => {
      const line = limit.line, len = limit.len;
      for (let l = 0; l < line; l++) for (let q = 0; q < len; q++) {
        const at = (limit.rows ? l * tw + q : q * tw + l) * 3;
        for (let k = 0; k < 3; k++) {
          let v = from[at + k] * kernel[0];
          for (let j = 1; j < kernel.length; j++) {
            if (q >= j) v += from[at + k - j * step] * kernel[j];
            if (q + j < len) v += from[at + k + j * step] * kernel[j];
          }
          to[at + k] = v;
        }
      }
    };
    const across = { rows: true, line: th, len: tw }, down = { rows: false, line: tw, len: th };
    blur(src, a, narrow, 3, across); blur(a, b, narrow, tw * 3, down);
    blur(src, a, wide, 3, across); blur(a, src, wide, tw * 3, down);
    const half = THREE.DataUtils.toHalfFloat;
    for (let i = 0, j = 0; i < b.length; i += 3, j += 4)
      for (let k = 0; k < 3; k++) this.half[j + k] = half(b[i + k] * 0.6 + src[i + k] * 0.6);
    this.lightTexture.needsUpdate = true;

    const per = this.grid.cols * this.grid.rows / (LX * LY);
    this.roomLights.forEach((l, i) => {
      const r = sums[i * 3] / per, g = sums[i * 3 + 1] / per, bl = sums[i * 3 + 2] / per, top = Math.max(r, g, bl);
      l.color.setRGB(top ? r / top : 0, top ? g / top : 0, top ? bl / top : 0);
      l.intensity = top * this.glow * 55;
    });
  }

  /** Eases pegs toward this.target and renders if anything changed. */
  frameTick(dt, time) {
    let fading = false;
    const goal = this.pending ? 0 : 1;
    if (this.fade !== goal) {
      fading = true;
      this.fade = goal ? Math.min(1, this.fade + dt * 2.2) : Math.max(0, this.fade - dt * 2.8);
      if (this.pending && this.fade === 0) { const g = this.pending; this.pending = null; this.#build(g); }
    }
    const { state, target } = this;
    const k = 1 - Math.exp(-dt * 11), f = this.fade;
    let moving = fading, shape = false;
    for (let i = 0; i < state.length; i++) {
      const goalV = target[i] * f, d = goalV - state[i];
      if (d === 0) continue;
      moving = true;
      state[i] = Math.abs(d) < 0.004 ? goalV : state[i] + d * k;
      if ((i & 3) === 3) shape = true;
    }
    if (moving) this.pegAttr.needsUpdate = true;
    this.shadowStale ||= shape;
    if (this.shadowStale && (time - this.shadowAt > 0.12 || !shape)) {
      this.renderer.shadowMap.needsUpdate = true;
      this.shadowStale = false; this.shadowAt = time;
    }

    if (this.drift) {
      this.controls.target.set(0, -1, 0);
      const d = this.fit * (1.0 + 0.05 * Math.sin(time * 0.07));
      const az = 0.2 * Math.sin(time * 0.09), el = 0.09 + 0.06 * Math.sin(time * 0.061);
      this.camera.position.lerp(new THREE.Vector3(Math.sin(az) * d, el * d, Math.cos(az) * d), Math.min(1, dt * 0.8));
      this.dirty = true;
    }
    this.controls.update();
    if (!moving && !this.dirty) return false;
    this.uniforms.uGlow.value = this.glow;
    if (moving || this.dirty) this.#lightField();
    this.dirty = false;
    this.composer.render(dt);
    this.#adapt(dt);
    return true;
  }

  /** Drops resolution a step when frames stay slow. */
  #adapt(dt) {
    if (dt > 0.25) return; // tab was in the background
    this.average += (dt - this.average) * 0.05;
    this.slow = this.average > 0.0185 ? this.slow + 1 : 0;
    if (this.slow > 25 && this.ratio > 0.8) {
      this.ratio = Math.max(0.8, this.ratio * 0.85);
      this.slow = 0;
      this.average = 1 / 60;
      this.#resize();
    }
  }
}
