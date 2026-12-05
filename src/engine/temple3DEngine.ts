import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { audioEngine } from './audioEngine';
import type { ObstacleKind, RunPhase, SkinConfig, UnitConfig, VocabWord } from '../types/game';
import type { ActiveObstacleInfo, RunnerEngineCallbacks } from './runnerCanvas';

export interface ProjectedPrompt3D {
  id: number;
  vocab: VocabWord;
  screenX: number; // 0..100 percentage
  screenY: number; // 0..100 percentage
  scale: number; // 0.7..1.15
  visible: boolean;
}

export interface Temple3DCallbacks extends RunnerEngineCallbacks {
  onProjectedPrompt?: (prompt: ProjectedPrompt3D | null) => void;
  onCallout?: (text: string, subtext: string | undefined, color: string) => void;
}

interface Obstacle3DEntity {
  id: number;
  vocab: VocabWord;
  laneX: number;
  z: number;
  kind: ObstacleKind;
  mesh: THREE.Group;
  cleared: boolean;
  hitCoach: boolean;
  spawnedAt: number;
}

interface Gem3DEntity {
  mesh: THREE.Mesh;
  laneX: number;
  z: number;
  collected: boolean;
}

interface Particle3D {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

// Pre-allocated scratch helpers (zero GC inside animation loop)
const _projVec = new THREE.Vector3();
const _dummyObj = new THREE.Object3D();
const _tmpColor = new THREE.Color();

const LANE_POSITIONS = [-2.35, 0, 2.35];

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createRoadTexture(unit: UnitConfig, maxAnisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  const isJungle = unit.biome === 'jungle';
  const isStorm = unit.biome === 'storm';
  const isGalaxy = unit.biome === 'galaxy';

  // Base road surface
  ctx.fillStyle = isJungle ? '#17251B' : isStorm ? '#131A2B' : isGalaxy ? '#0D1028' : '#12192A';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle carved stone blocks / metallic plating pattern
  ctx.strokeStyle = isJungle ? 'rgba(132, 204, 22, 0.14)' : 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 3;
  for (let y = 0; y < 512; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }
  for (let x = 0; x < 512; x += 128) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 512);
    ctx.stroke();
  }

  // Luminous outer curb trims
  ctx.fillStyle = unit.theme.accent;
  ctx.fillRect(0, 0, 20, 512);
  ctx.fillRect(492, 0, 20, 512);

  // Dashed lane divider rails (3 Temple Run lanes)
  ctx.fillStyle = unit.theme.accent;
  ctx.globalAlpha = 0.65;
  for (let y = 16; y < 512; y += 96) {
    ctx.fillRect(168, y, 8, 52);
    ctx.fillRect(336, y, 8, 52);
  }

  // Subtle forward chevron speed markers in center lane
  ctx.globalAlpha = 0.22;
  ctx.strokeStyle = unit.theme.secondary;
  ctx.lineWidth = 6;
  for (let y = 64; y < 512; y += 256) {
    ctx.beginPath();
    ctx.moveTo(212, y + 36);
    ctx.lineTo(256, y);
    ctx.lineTo(300, y + 36);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 14);
  tex.anisotropy = Math.min(8, maxAnisotropy);
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.6, 'rgba(0, 0, 0, 0.25)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class Temple3DRunnerEngine {
  private container: HTMLElement;
  private unit: UnitConfig;
  private skin: SkinConfig;
  private callbacks: Temple3DCallbacks;

  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private envMap: THREE.Texture | null = null;
  private roadTexture: THREE.CanvasTexture;

  private frameId = 0;
  private destroyed = false;
  private lastTs = 0;
  private elapsed = 0;

  // Game state
  private phase: RunPhase = 'PHASE_1';
  private paused = false;
  private slowMoActive = false;
  private timeScale = 1;
  private speedMultiplier = 1;
  private worldSpeed = 24;
  private combo = 0;

  // Player 3D hierarchy & kinematics
  private playerRoot: THREE.Group;
  private playerVisual: THREE.Group;
  private leftLeg: THREE.Mesh;
  private rightLeg: THREE.Mesh;
  private leftArm: THREE.Mesh;
  private rightArm: THREE.Mesh;
  private thrusterFlame: THREE.Mesh;
  private shieldBubble: THREE.Mesh;
  private audioRing: THREE.Mesh;
  private contactShadow: THREE.Mesh;
  private skinAccessoryGroup: THREE.Group;
  private suitMaterial: THREE.MeshStandardMaterial;
  private visorMaterial: THREE.MeshStandardMaterial;

  private playerY = 0;
  private playerVy = 0;
  private playerLaneX = 0;
  private targetLaneX = 0;
  private backflipAngle = 0;
  private isBackflipping = false;
  private slideTimer = 0;
  private dashTimer = 0;
  private nitroTimer = 0;
  private shieldFlashTimer = 0;
  private shakeTime = 0;
  private shakeIntensity = 0;

  // Environment & instanced scenery
  private roadsideProps: THREE.InstancedMesh;
  private propData: Array<{ x: number; z: number; scale: number; rotY: number }> = [];
  private eqBarsMesh: THREE.InstancedMesh;
  private eqBarCount = 24;

  // Obstacles, gems, pursuer, energy gate
  private vocabQueue: VocabWord[];
  private nextVocabIdx = 0;
  private obstacleSeq = 1;
  private obstacles: Obstacle3DEntity[] = [];
  private activeObstacleId: number | null = null;
  private spawnCooldown = 0.7;
  private phase1Finished = false;

  private gems: Gem3DEntity[] = [];
  private gemSpawnTimer = 0;
  private gemGeo: THREE.OctahedronGeometry;
  private gemMat: THREE.MeshStandardMaterial;

  private pursuerGroup: THREE.Group;
  private pursuerZ = 4.6;
  private gateGroup: THREE.Group;
  private gateLeftCurtain: THREE.Mesh;
  private gateRightCurtain: THREE.Mesh;
  private gateOpenProgress = 0;
  private gateOpening = false;

  // 3D burst particles (instanced for minimal draw calls)
  private particleMesh: THREE.InstancedMesh;
  private particles: Particle3D[] = [];
  private maxParticles = 70;

  private handleContextLost: (e: Event) => void;
  private handleContextRestored: () => void;

  constructor(
    container: HTMLElement,
    unit: UnitConfig,
    skin: SkinConfig,
    vocabQueue: VocabWord[],
    speedMode: 'normal' | 'fast',
    callbacks: Temple3DCallbacks
  ) {
    this.container = container;
    this.unit = unit;
    this.skin = skin;
    this.vocabQueue = vocabQueue;
    this.speedMultiplier = speedMode === 'fast' ? 1.24 : 1.0;
    this.callbacks = callbacks;

    this.isSoftwareGl = detectSoftwareWebGL();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
    );
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.container.appendChild(this.renderer.domElement);

    // WebGL Context Safety Listeners
    this.handleContextLost = (e: Event) => {
      e.preventDefault();
      this.paused = true;
    };
    this.handleContextRestored = () => {
      this.paused = false;
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored);

    // Scene, Fog & Studio Environment Reflections (RoomEnvironment)
    this.scene = new THREE.Scene();
    const bgHex = new THREE.Color(unit.theme.skyTop);
    this.scene.background = bgHex;
    this.scene.fog = new THREE.FogExp2(bgHex.getHex(), 0.0155);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envMap;
    pmrem.dispose();

    // Third-person Temple Run Perspective Camera
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(640, rect.width || 1280);
    const h = Math.max(360, rect.height || 600);
    this.camera = new THREE.PerspectiveCamera(62, w / h, 0.2, 160);
    this.camera.position.set(0, 4.9, 8.2);
    this.camera.lookAt(0, 1.8, -14);
    this.renderer.setSize(w, h, false);

    // 3-Point Warm/Cool Studio Lighting Rig
    const hemi = new THREE.HemisphereLight(
      new THREE.Color(unit.theme.accent).lerp(new THREE.Color('#DCEBFF'), 0.65),
      new THREE.Color('#090E1A'),
      0.85
    );
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#FFF3DC', 1.65);
    keyLight.position.set(12, 22, 14);
    keyLight.castShadow = !this.isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 75;
    keyLight.shadow.camera.left = -18;
    keyLight.shadow.camera.right = 18;
    keyLight.shadow.camera.top = 24;
    keyLight.shadow.camera.bottom = -14;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(unit.theme.accent, 1.1);
    rimLight.position.set(-10, 9, -20);
    this.scene.add(rimLight);

    // Elevated 3-Lane Temple Run Road + Flanking Vista Terrain
    this.roadTexture = createRoadTexture(unit, this.renderer.capabilities.getMaxAnisotropy());
    const roadGeo = new THREE.PlaneGeometry(9.2, 170);
    const roadMat = new THREE.MeshStandardMaterial({
      map: this.roadTexture,
      roughness: 0.58,
      metalness: 0.22,
    });
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.rotation.x = -Math.PI / 2;
    roadMesh.position.set(0, 0, -68);
    roadMesh.receiveShadow = true;
    this.scene.add(roadMesh);

    // Side structural ledges beneath road (no floating paper plane)
    const deckGeo = new THREE.BoxGeometry(9.6, 1.4, 170);
    const deckMat = new THREE.MeshStandardMaterial({
      color: '#0D1526',
      roughness: 0.72,
      metalness: 0.25,
    });
    const deckMesh = new THREE.Mesh(deckGeo, deckMat);
    deckMesh.position.set(0, -0.72, -68);
    this.scene.add(deckMesh);

    // Vast outer terrain floor below elevated temple bridge (natural outdoor perimeter)
    const abyssGeo = new THREE.PlaneGeometry(240, 220);
    const abyssMat = new THREE.MeshStandardMaterial({
      color: unit.theme.skyBottom,
      roughness: 0.9,
      metalness: 0.05,
    });
    const abyssMesh = new THREE.Mesh(abyssGeo, abyssMat);
    abyssMesh.rotation.x = -Math.PI / 2;
    abyssMesh.position.set(0, -4.5, -75);
    this.scene.add(abyssMesh);

    // Galaxy biome distant ringed planet in sky
    if (unit.biome === 'galaxy') {
      const planetGroup = new THREE.Group();
      const planet = new THREE.Mesh(
        new THREE.SphereGeometry(9.5, 24, 24),
        new THREE.MeshStandardMaterial({
          color: '#312E81',
          emissive: '#4338CA',
          emissiveIntensity: 0.28,
          roughness: 0.65,
          metalness: 0.15,
        })
      );
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(15.5, 1.1, 10, 48),
        new THREE.MeshStandardMaterial({
          color: '#818CF8',
          emissive: '#6366F1',
          emissiveIntensity: 0.35,
          roughness: 0.4,
          metalness: 0.5,
        })
      );
      ring.rotation.x = Math.PI * 0.42;
      ring.rotation.y = 0.25;
      planetGroup.add(planet, ring);
      planetGroup.position.set(22, 24, -108);
      this.scene.add(planetGroup);
    }

    // Instanced Roadside 3D Scenery (Temple Columns / Rainforest Trees / Storm Pylons / Asteroids)
    const propSetup = this.createRoadsideInstancedProps();
    this.roadsideProps = propSetup.mesh;
    this.propData = propSetup.data;
    this.scene.add(this.roadsideProps);

    // Instanced Audio-Reactive 3D Equalizer Pillars along road curbs
    const eqGeo = new THREE.BoxGeometry(0.42, 1, 0.9);
    eqGeo.translate(0, 0.5, 0); // bottom-center pivot
    const eqMat = new THREE.MeshStandardMaterial({
      color: unit.theme.accent,
      emissive: unit.theme.accent,
      emissiveIntensity: 0.55,
      roughness: 0.28,
      metalness: 0.5,
    });
    this.eqBarsMesh = new THREE.InstancedMesh(eqGeo, eqMat, this.eqBarCount);
    this.eqBarsMesh.frustumCulled = false;
    this.scene.add(this.eqBarsMesh);

    // Composite 8-Part 3D Explorer Character
    this.suitMaterial = new THREE.MeshStandardMaterial({
      color: skin.primaryColor,
      roughness: 0.32,
      metalness: 0.55,
    });
    this.visorMaterial = new THREE.MeshStandardMaterial({
      color: skin.visorColor,
      emissive: skin.visorColor,
      emissiveIntensity: 0.65,
      roughness: 0.12,
      metalness: 0.8,
    });

    const builtPlayer = this.buildCompositeExplorer();
    this.playerRoot = builtPlayer.root;
    this.playerVisual = builtPlayer.visual;
    this.leftLeg = builtPlayer.leftLeg;
    this.rightLeg = builtPlayer.rightLeg;
    this.leftArm = builtPlayer.leftArm;
    this.rightArm = builtPlayer.rightArm;
    this.thrusterFlame = builtPlayer.thrusterFlame;
    this.shieldBubble = builtPlayer.shieldBubble;
    this.audioRing = builtPlayer.audioRing;
    this.contactShadow = builtPlayer.contactShadow;
    this.skinAccessoryGroup = builtPlayer.skinAccessoryGroup;
    this.rebuildSkinAccessory();
    this.scene.add(this.playerRoot);

    // Shared Gem Geometry & Material
    this.gemGeo = new THREE.OctahedronGeometry(0.42, 0);
    this.gemMat = new THREE.MeshStandardMaterial({
      color: '#FACC15',
      emissive: '#F59E0B',
      emissiveIntensity: 0.55,
      roughness: 0.18,
      metalness: 0.85,
    });

    // Phase 2 3D Pursuer (Swirling Vortex / Predator / Black Hole)
    this.pursuerGroup = this.buildPursuer3D();
    this.pursuerGroup.visible = false;
    this.scene.add(this.pursuerGroup);

    // Phase 3 3D Temple Energy Gate
    const builtGate = this.buildEnergyGate3D();
    this.gateGroup = builtGate.group;
    this.gateLeftCurtain = builtGate.leftCurtain;
    this.gateRightCurtain = builtGate.rightCurtain;
    this.gateGroup.visible = false;
    this.scene.add(this.gateGroup);

    // Instanced 3D Burst Particles
    const pGeo = new THREE.OctahedronGeometry(0.18, 0);
    const pMat = new THREE.MeshBasicMaterial({ color: '#FACC15' });
    this.particleMesh = new THREE.InstancedMesh(pGeo, pMat, this.maxParticles);
    this.particleMesh.frustumCulled = false;
    this.scene.add(this.particleMesh);
    for (let i = 0; i < this.maxParticles; i++) {
      _dummyObj.scale.set(0, 0, 0);
      _dummyObj.updateMatrix();
      this.particleMesh.setMatrixAt(i, _dummyObj.matrix);
    }

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }
  }

  private createRoadsideInstancedProps(): {
    mesh: THREE.InstancedMesh;
    data: Array<{ x: number; z: number; scale: number; rotY: number }>;
  } {
    const count = 44;
    let geo: THREE.BufferGeometry;
    let mat: THREE.MeshStandardMaterial;

    if (this.unit.biome === 'jungle') {
      // Tapered temple jungle monolith/tree silhouette
      geo = new THREE.ConeGeometry(1.4, 7.5, 6);
      geo.translate(0, 3.75, 0);
      mat = new THREE.MeshStandardMaterial({
        color: '#22492A',
        roughness: 0.82,
        metalness: 0.08,
      });
    } else if (this.unit.biome === 'galaxy') {
      // Faceted orbital asteroid crystals
      geo = new THREE.DodecahedronGeometry(1.5, 0);
      mat = new THREE.MeshStandardMaterial({
        color: '#334155',
        emissive: '#312E81',
        emissiveIntensity: 0.25,
        roughness: 0.68,
        metalness: 0.35,
      });
    } else {
      // Tall beveled storm / neon adventure pylons
      geo = new THREE.CylinderGeometry(0.45, 0.85, 8.5, 6);
      geo.translate(0, 4.25, 0);
      mat = new THREE.MeshStandardMaterial({
        color: '#1E293B',
        emissive: this.unit.theme.accent,
        emissiveIntensity: 0.14,
        roughness: 0.55,
        metalness: 0.48,
      });
    }

    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.frustumCulled = false;
    const data: Array<{ x: number; z: number; scale: number; rotY: number }> = [];

    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const x = side * (7.2 + (i % 4) * 2.1);
      const z = -i * 3.8;
      const scale = 0.85 + Math.random() * 0.35;
      const rotY = Math.random() * Math.PI * 2;
      data.push({ x, z, scale, rotY });

      _tmpColor.set(mat.color).offsetHSL(0, 0, (Math.random() - 0.5) * 0.08);
      mesh.setColorAt(i, _tmpColor);
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

    return { mesh, data };
  }

  private buildCompositeExplorer() {
    const root = new THREE.Group();
    const visual = new THREE.Group();
    root.add(visual);

    const darkJointMat = new THREE.MeshStandardMaterial({
      color: '#111827',
      roughness: 0.72,
      metalness: 0.2,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: '#E2E8F0',
      roughness: 0.25,
      metalness: 0.75,
    });

    // 1. Torso armor (primary silhouette)
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.86, 0.46), this.suitMaterial);
    torso.position.set(0, 1.24, 0);
    torso.castShadow = true;
    visual.add(torso);

    // 2. Back thruster pack
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.62, 0.26), darkJointMat);
    pack.position.set(0, 1.28, 0.32);
    pack.castShadow = true;
    visual.add(pack);

    // 3. Thruster nozzle accent + energy flame cone
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.16, 10), trimMat);
    nozzle.position.set(0, 0.94, 0.34);
    visual.add(nozzle);

    const thrusterFlame = new THREE.Mesh(
      new THREE.ConeGeometry(0.18, 0.9, 8),
      new THREE.MeshBasicMaterial({ color: '#FACC15' })
    );
    thrusterFlame.rotation.x = Math.PI;
    thrusterFlame.position.set(0, 0.42, 0.38);
    thrusterFlame.visible = false;
    visual.add(thrusterFlame);

    // 4. Helmet + Glowing Visor
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.36, 16, 14), this.suitMaterial);
    helmet.position.set(0, 1.94, 0);
    helmet.castShadow = true;
    visual.add(helmet);

    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.2, 0.22), this.visorMaterial);
    visor.position.set(0, 1.95, -0.26);
    visual.add(visor);

    // 5 & 6. Articulated Legs (pivoted at hip)
    const legGeo = new THREE.BoxGeometry(0.24, 0.78, 0.26);
    legGeo.translate(0, -0.39, 0);
    const leftLeg = new THREE.Mesh(legGeo, darkJointMat);
    leftLeg.position.set(-0.2, 0.82, 0);
    leftLeg.castShadow = true;
    const rightLeg = new THREE.Mesh(legGeo, darkJointMat);
    rightLeg.position.set(0.2, 0.82, 0);
    rightLeg.castShadow = true;
    visual.add(leftLeg, rightLeg);

    // 7 & 8. Articulated Arms (pivoted at shoulder)
    const armGeo = new THREE.BoxGeometry(0.2, 0.66, 0.22);
    armGeo.translate(0, -0.33, 0);
    const leftArm = new THREE.Mesh(armGeo, this.suitMaterial);
    leftArm.position.set(-0.5, 1.54, 0);
    const rightArm = new THREE.Mesh(armGeo, this.suitMaterial);
    rightArm.position.set(0.5, 1.54, 0);
    visual.add(leftArm, rightArm);

    // 9. Skin-specific 3D accessories
    const skinAccessoryGroup = new THREE.Group();
    visual.add(skinAccessoryGroup);

    // Audio-reactive glowing voice ring at feet
    const audioRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.75, 0.055, 8, 28),
      new THREE.MeshBasicMaterial({
        color: this.unit.theme.accent,
        transparent: true,
        opacity: 0.7,
      })
    );
    audioRing.rotation.x = Math.PI / 2;
    audioRing.position.set(0, 0.08, 0);
    root.add(audioRing);

    // Protective shield bubble on coach hit
    const shieldBubble = new THREE.Mesh(
      new THREE.SphereGeometry(1.45, 20, 16),
      new THREE.MeshBasicMaterial({
        color: '#38BDF8',
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
        wireframe: true,
      })
    );
    shieldBubble.position.set(0, 1.2, 0);
    shieldBubble.visible = false;
    root.add(shieldBubble);

    // Grounded Contact Shadow Plane (prevents floating look)
    const contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.85, 1.85),
      new THREE.MeshBasicMaterial({
        map: createContactShadowTexture(),
        transparent: true,
        depthWrite: false,
        opacity: 0.55,
      })
    );
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.set(0, 0.03, 0);
    root.add(contactShadow);

    return {
      root,
      visual,
      leftLeg,
      rightLeg,
      leftArm,
      rightArm,
      thrusterFlame,
      shieldBubble,
      audioRing,
      contactShadow,
      skinAccessoryGroup,
    };
  }

  private rebuildSkinAccessory(): void {
    while (this.skinAccessoryGroup.children.length > 0) {
      const child = this.skinAccessoryGroup.children[0] as THREE.Mesh;
      child.geometry?.dispose();
      if (child.material && !Array.isArray(child.material)) {
        child.material.dispose();
      }
      this.skinAccessoryGroup.remove(child);
    }

    if (this.skin.id === 'diver') {
      const tankMat = new THREE.MeshStandardMaterial({ color: '#06B6D4', roughness: 0.25, metalness: 0.7 });
      const tankL = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.62, 10), tankMat);
      tankL.position.set(-0.18, 1.32, 0.44);
      const tankR = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.62, 10), tankMat);
      tankR.position.set(0.18, 1.32, 0.44);
      this.skinAccessoryGroup.add(tankL, tankR);
    } else if (this.skin.id === 'jungle') {
      const cape = new THREE.Mesh(
        new THREE.BoxGeometry(0.84, 0.72, 0.06),
        new THREE.MeshStandardMaterial({ color: '#4ADE80', roughness: 0.8, metalness: 0.05 })
      );
      cape.position.set(0, 1.15, 0.48);
      cape.rotation.x = 0.22;
      this.skinAccessoryGroup.add(cape);
    } else if (this.skin.id === 'racer') {
      const wingMat = new THREE.MeshStandardMaterial({
        color: '#FB923C',
        emissive: '#F97316',
        emissiveIntensity: 0.35,
        roughness: 0.25,
        metalness: 0.6,
      });
      const wingL = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.12, 0.28), wingMat);
      wingL.position.set(-0.62, 1.38, 0.32);
      wingL.rotation.z = 0.28;
      const wingR = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.12, 0.28), wingMat);
      wingR.position.set(0.62, 1.38, 0.32);
      wingR.rotation.z = -0.28;
      this.skinAccessoryGroup.add(wingL, wingR);
    } else if (this.skin.id === 'astronaut') {
      const halo = new THREE.Mesh(
        new THREE.TorusGeometry(0.48, 0.04, 8, 24),
        new THREE.MeshStandardMaterial({
          color: '#E0E7FF',
          emissive: '#818CF8',
          emissiveIntensity: 0.5,
          roughness: 0.2,
          metalness: 0.85,
        })
      );
      halo.position.set(0, 1.94, 0);
      halo.rotation.x = Math.PI * 0.42;
      this.skinAccessoryGroup.add(halo);
    }
  }

  private buildObstacleMesh(kind: ObstacleKind): THREE.Group {
    const group = new THREE.Group();
    const metalMat = new THREE.MeshStandardMaterial({
      color: '#1E293B',
      roughness: 0.42,
      metalness: 0.65,
    });
    const hazardMat = new THREE.MeshStandardMaterial({
      color: '#FB7185',
      emissive: '#E11D48',
      emissiveIntensity: 0.55,
      roughness: 0.24,
      metalness: 0.35,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: this.unit.theme.accent,
      emissive: this.unit.theme.accent,
      emissiveIntensity: 0.5,
      roughness: 0.25,
      metalness: 0.5,
    });

    if (kind === 'spikes') {
      const base = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.35, 1.1), metalMat);
      base.position.y = 0.175;
      group.add(base);
      for (let i = -1; i <= 1; i++) {
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.36, 1.55, 5), hazardMat);
        spike.position.set(i * 0.72, 1.05, 0);
        spike.castShadow = true;
        group.add(spike);
      }
    } else if (kind === 'laser') {
      const postL = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 2.7, 8), metalMat);
      postL.position.set(-1.35, 1.35, 0);
      const postR = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 2.7, 8), metalMat);
      postR.position.set(1.35, 1.35, 0);
      const beamTop = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 2.7, 8), hazardMat);
      beamTop.rotation.z = Math.PI / 2;
      beamTop.position.set(0, 2.15, 0);
      const beamMid = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.7, 8), hazardMat);
      beamMid.rotation.z = Math.PI / 2;
      beamMid.position.set(0, 1.45, 0);
      group.add(postL, postR, beamTop, beamMid);
    } else if (kind === 'boulder') {
      const rock = new THREE.Mesh(
        new THREE.DodecahedronGeometry(1.15, 0),
        new THREE.MeshStandardMaterial({
          color: this.unit.biome === 'jungle' ? '#3F6212' : '#334155',
          emissive: this.unit.theme.secondary,
          emissiveIntensity: 0.18,
          roughness: 0.78,
          metalness: 0.18,
        })
      );
      rock.position.y = 1.15;
      rock.name = 'spinRock';
      rock.castShadow = true;
      group.add(rock);
    } else if (kind === 'pit') {
      const chasm = new THREE.Mesh(
        new THREE.BoxGeometry(2.8, 0.16, 2.4),
        new THREE.MeshStandardMaterial({
          color: '#03050C',
          emissive: '#F97316',
          emissiveIntensity: 0.32,
          roughness: 0.9,
        })
      );
      chasm.position.y = 0.08;
      const rimFront = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.22, 0.18), accentMat);
      rimFront.position.set(0, 0.15, 1.2);
      const rimBack = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.22, 0.18), accentMat);
      rimBack.position.set(0, 0.15, -1.2);
      group.add(chasm, rimFront, rimBack);
    } else {
      // Rhythm Launch Pad
      const padBase = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.24, 2.2), metalMat);
      padBase.position.y = 0.12;
      const padGlow = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.12, 1.8), accentMat);
      padGlow.position.y = 0.26;
      const arch = new THREE.Mesh(new THREE.TorusGeometry(1.1, 0.08, 8, 20, Math.PI), accentMat);
      arch.position.set(0, 0.35, 0);
      group.add(padBase, padGlow, arch);
    }

    return group;
  }

  private buildPursuer3D(): THREE.Group {
    const group = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.35, 1),
      new THREE.MeshStandardMaterial({
        color: '#E11D48',
        emissive: '#F43F5E',
        emissiveIntensity: 0.65,
        roughness: 0.3,
        metalness: 0.5,
      })
    );
    core.position.y = 2.0;
    group.add(core);

    const ringMat = new THREE.MeshStandardMaterial({
      color: this.unit.theme.accent,
      emissive: this.unit.theme.accent,
      emissiveIntensity: 0.5,
      roughness: 0.3,
      metalness: 0.6,
    });
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.4 + i * 0.55, 0.09, 8, 24), ringMat);
      ring.position.y = 1.2 + i * 0.85;
      ring.rotation.x = Math.PI / 2 + (i - 1) * 0.22;
      ring.name = `ring_${i}`;
      group.add(ring);
    }
    return group;
  }

  private buildEnergyGate3D() {
    const group = new THREE.Group();
    const pillarMat = new THREE.MeshStandardMaterial({
      color: '#121A2D',
      roughness: 0.38,
      metalness: 0.72,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: this.unit.theme.accent,
      emissive: this.unit.theme.accent,
      emissiveIntensity: 0.65,
      roughness: 0.2,
      metalness: 0.6,
    });

    const leftPillar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 6.8, 1.3), pillarMat);
    leftPillar.position.set(-3.4, 3.4, 0);
    const rightPillar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 6.8, 1.3), pillarMat);
    rightPillar.position.set(3.4, 3.4, 0);
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(8.4, 1.1, 1.5), pillarMat);
    lintel.position.set(0, 7.1, 0);
    const crest = new THREE.Mesh(new THREE.OctahedronGeometry(0.75, 0), trimMat);
    crest.position.set(0, 8.2, 0);

    const curtainMat = new THREE.MeshStandardMaterial({
      color: this.unit.theme.accent,
      emissive: this.unit.theme.accent,
      emissiveIntensity: 0.45,
      transparent: true,
      opacity: 0.42,
      roughness: 0.15,
      metalness: 0.2,
    });
    const leftCurtain = new THREE.Mesh(new THREE.BoxGeometry(2.85, 6.4, 0.24), curtainMat);
    leftCurtain.position.set(-1.42, 3.2, 0);
    const rightCurtain = new THREE.Mesh(new THREE.BoxGeometry(2.85, 6.4, 0.24), curtainMat);
    rightCurtain.position.set(1.42, 3.2, 0);

    group.add(leftPillar, rightPillar, lintel, crest, leftCurtain, rightCurtain);
    group.position.set(0, 0, -13);
    return { group, leftCurtain, rightCurtain };
  }

  public resize(): void {
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(640, Math.round(rect.width || 1280));
    const h = Math.max(360, Math.round(rect.height || 600));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  public setPhase(nextPhase: RunPhase): void {
    this.phase = nextPhase;
    this.slowMoActive = false;
    this.timeScale = 1;

    if (nextPhase === 'PHASE_2') {
      this.clearAllObstacles();
      this.callbacks.onProjectedPrompt?.(null);
      this.callbacks.onActiveObstacleChange(null);
      this.pursuerGroup.visible = true;
      this.pursuerZ = 4.4;
      this.gateGroup.visible = false;
      this.callbacks.onCallout?.('3D FLUENCY CHASE!', 'Speak chunks for Nitro Boost', this.unit.theme.accent);
    } else if (nextPhase === 'PHASE_3') {
      this.clearAllObstacles();
      this.clearAllGems();
      this.callbacks.onProjectedPrompt?.(null);
      this.callbacks.onActiveObstacleChange(null);
      this.pursuerGroup.visible = false;
      this.gateGroup.visible = true;
      this.gateOpening = false;
      this.gateOpenProgress = 0;
      this.targetLaneX = 0;
      this.playerY = 0;
      this.playerVy = 0;
      this.isBackflipping = false;
      this.backflipAngle = 0;
    }
  }

  public setSpeedMode(mode: 'normal' | 'fast'): void {
    this.speedMultiplier = mode === 'fast' ? 1.24 : 1.0;
  }

  public setSkin(skin: SkinConfig): void {
    this.skin = skin;
    this.suitMaterial.color.set(skin.primaryColor);
    this.visorMaterial.color.set(skin.visorColor);
    this.visorMaterial.emissive.set(skin.visorColor);
    this.rebuildSkinAccessory();
  }

  public setCombo(combo: number): void {
    this.combo = combo;
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused) this.lastTs = performance.now();
  }

  public clearActiveObstacle(quality: 'perfect' | 'good', obstacleId?: number): boolean {
    const target = this.obstacles.find(
      (o) => !o.cleared && (obstacleId ? o.id === obstacleId : o.id === this.activeObstacleId)
    );
    if (!target) return false;

    target.cleared = true;
    this.slowMoActive = false;
    this.timeScale = 1;

    // Smooth Temple Run lane weave + jump/backflip/slide
    if (quality === 'perfect') {
      this.dashTimer = 0.55;
      if (target.vocab.action === 'slide') {
        this.slideTimer = 0.55;
      } else {
        this.playerVy = 12.6;
        this.isBackflipping = true;
        this.backflipAngle = 0;
      }
      this.triggerShake(0.18, 0.25);
      this.spawnBurst(this.playerLaneX, this.playerY + 1.4, 0, 26);
      this.callbacks.onCallout?.('PERFECT!', target.vocab.word.toUpperCase(), '#FACC15');
    } else {
      if (target.vocab.action === 'slide') {
        this.slideTimer = 0.58;
      } else {
        this.playerVy = 10.6;
      }
      this.spawnBurst(this.playerLaneX, this.playerY + 1.2, 0, 14);
      this.callbacks.onCallout?.('GOOD!', target.vocab.word.toUpperCase(), '#34D399');
    }

    this.selectNextActiveObstacle();
    return true;
  }

  public resumeFromCoach(obstacleId: number): void {
    const target = this.obstacles.find((o) => o.id === obstacleId);
    if (target) {
      target.cleared = true;
      target.mesh.visible = false;
    }
    this.slowMoActive = false;
    this.timeScale = 1;
    this.playerVy = 10.4;
    this.dashTimer = 0.4;
    this.spawnBurst(this.playerLaneX, 1.2, 0, 18);
    this.callbacks.onCallout?.('NICE RECOVERY!', undefined, '#38BDF8');
    this.selectNextActiveObstacle();
  }

  public triggerNitroBoost(chunkText?: string): void {
    this.nitroTimer = 0.9;
    this.dashTimer = 0.6;
    this.pursuerZ = Math.min(7.8, this.pursuerZ + 1.6);
    this.targetLaneX = LANE_POSITIONS[Math.floor(Math.random() * LANE_POSITIONS.length)];
    this.triggerShake(0.16, 0.22);
    this.spawnBurst(this.playerLaneX, 1.3, 0, 24);
    this.callbacks.onCallout?.('NITRO BOOST!', chunkText ? `"${chunkText}"` : undefined, '#FACC15');
  }

  public triggerGateOpen(): void {
    this.gateOpening = true;
    this.triggerShake(0.32, 0.3);
    this.spawnBurst(0, 3.2, -13, 45);
    this.callbacks.onCallout?.('GATE UNLOCKED!', 'Explorer Badge Earned', '#FACC15');
  }

  private triggerShake(duration: number, intensity: number): void {
    this.shakeTime = Math.max(this.shakeTime, duration);
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
  }

  private spawnBurst(x: number, y: number, z: number, count: number): void {
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= this.maxParticles) this.particles.shift();
      this.particles.push({
        x,
        y,
        z,
        vx: (Math.random() - 0.5) * 9,
        vy: 2 + Math.random() * 7,
        vz: (Math.random() - 0.5) * 9,
        life: 0.45 + Math.random() * 0.35,
        maxLife: 0.8,
      });
    }
  }

  private selectNextActiveObstacle(): void {
    const next = this.obstacles.find((o) => !o.cleared && o.z < 1.2);
    if (next) {
      if (this.activeObstacleId !== next.id) {
        this.activeObstacleId = next.id;
        this.targetLaneX = next.laneX; // Guide explorer toward approaching obstacle's lane
        this.callbacks.onActiveObstacleChange({
          id: next.id,
          vocab: next.vocab,
          spawnedAt: next.spawnedAt,
          progress: Math.max(0, Math.min(1, (next.z + 65) / 65)),
        });
      }
    } else if (this.activeObstacleId !== null) {
      this.activeObstacleId = null;
      this.callbacks.onActiveObstacleChange(null);
      this.callbacks.onProjectedPrompt?.(null);
    }
  }

  private clearAllObstacles(): void {
    for (const obs of this.obstacles) {
      this.scene.remove(obs.mesh);
    }
    this.obstacles = [];
    this.activeObstacleId = null;
  }

  private clearAllGems(): void {
    for (const g of this.gems) {
      this.scene.remove(g.mesh);
    }
    this.gems = [];
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.destroyed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  public start(): void {
    this.lastTs = performance.now();
    const tick = () => {
      if (this.destroyed) return;
      const now = performance.now();
      const rawDt = Math.min(0.05, Math.max(0.001, (now - this.lastTs) / 1000));
      this.lastTs = now;

      if (!this.paused) {
        this.update(rawDt);
      }
      this.renderer.render(this.scene, this.camera);

      if (this.isSoftwareGl) {
        this.afterDraw(tick);
      } else {
        this.frameId = window.requestAnimationFrame(tick);
      }
    };

    if (this.isSoftwareGl) {
      this.frameId = window.setTimeout(tick, 16);
    } else {
      this.frameId = window.requestAnimationFrame(tick);
    }
  }

  private update(rawDt: number): void {
    const micLevel = audioEngine.sampleMicLevel();
    const spectrum = audioEngine.getSpectrumBars(12);

    const targetScale = this.slowMoActive ? 0.06 : 1;
    this.timeScale = THREE.MathUtils.damp(this.timeScale, targetScale, 10, rawDt);
    const dt = rawDt * this.timeScale;
    this.elapsed += dt;

    // Compute world forward speed
    if (this.phase === 'PHASE_1') {
      const ramp = 1 + (this.nextVocabIdx / Math.max(1, this.vocabQueue.length)) * 0.22;
      this.worldSpeed = 20.5 * ramp * this.speedMultiplier + (this.dashTimer > 0 ? 9 : 0);
    } else if (this.phase === 'PHASE_2') {
      this.worldSpeed = 29 * this.speedMultiplier + (this.nitroTimer > 0 ? 15 : 0);
    } else {
      this.worldSpeed = this.gateOpening ? 24 : 0;
    }

    // Scroll road texture & roadside instanced props
    this.roadTexture.offset.y -= this.worldSpeed * dt * 0.082;

    for (let i = 0; i < this.propData.length; i++) {
      const item = this.propData[i];
      item.z += this.worldSpeed * dt;
      if (item.z > 14) {
        item.z -= 168;
      }
      _dummyObj.position.set(item.x, this.unit.biome === 'galaxy' ? 2.5 + Math.sin(i + this.elapsed) * 1.4 : -0.2, item.z);
      _dummyObj.rotation.set(
        this.unit.biome === 'galaxy' ? this.elapsed * 0.4 + i : 0,
        item.rotY + (this.unit.biome === 'galaxy' ? this.elapsed * 0.5 : 0),
        0
      );
      _dummyObj.scale.setScalar(item.scale);
      _dummyObj.updateMatrix();
      this.roadsideProps.setMatrixAt(i, _dummyObj.matrix);
    }
    this.roadsideProps.instanceMatrix.needsUpdate = true;

    // Update Audio-Reactive 3D Equalizer Bars along track edges
    for (let i = 0; i < this.eqBarCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const idx = Math.floor(i / 2);
      const amp = spectrum[idx % spectrum.length];
      _dummyObj.position.set(side * 4.85, 0.02, -4 - idx * 4.5);
      _dummyObj.rotation.set(0, 0, 0);
      _dummyObj.scale.set(1, 0.35 + amp * 3.8, 1);
      _dummyObj.updateMatrix();
      this.eqBarsMesh.setMatrixAt(i, _dummyObj.matrix);
    }
    this.eqBarsMesh.instanceMatrix.needsUpdate = true;

    // Update timers
    if (this.slideTimer > 0) this.slideTimer = Math.max(0, this.slideTimer - dt);
    if (this.dashTimer > 0) this.dashTimer = Math.max(0, this.dashTimer - dt);
    if (this.nitroTimer > 0) this.nitroTimer = Math.max(0, this.nitroTimer - dt);
    if (this.shieldFlashTimer > 0) this.shieldFlashTimer = Math.max(0, this.shieldFlashTimer - rawDt);
    if (this.shakeTime > 0) this.shakeTime = Math.max(0, this.shakeTime - rawDt);

    // Player lane damping & vertical gravity
    this.playerLaneX = THREE.MathUtils.damp(this.playerLaneX, this.targetLaneX, 8, rawDt);
    const gravity = 32;
    if (this.playerY > 0 || this.playerVy > 0) {
      this.playerVy -= gravity * dt;
      this.playerY += this.playerVy * dt;
      if (this.isBackflipping) {
        this.backflipAngle -= dt * Math.PI * 3.8;
      }
      if (this.playerY <= 0) {
        this.playerY = 0;
        this.playerVy = 0;
        this.isBackflipping = false;
        this.backflipAngle = 0;
      }
    }

    // Apply transforms to Composite 3D Explorer
    this.playerRoot.position.set(this.playerLaneX, 0, 0);
    this.playerVisual.position.y = this.playerY;
    const isSliding = this.slideTimer > 0;
    this.playerVisual.scale.y = THREE.MathUtils.damp(this.playerVisual.scale.y, isSliding ? 0.56 : 1, 14, rawDt);
    this.playerVisual.rotation.x = this.isBackflipping
      ? this.backflipAngle
      : this.phase === 'PHASE_3' && !this.gateOpening
        ? 0
        : -0.14;
    this.playerVisual.rotation.z = THREE.MathUtils.damp(
      this.playerVisual.rotation.z,
      (this.playerLaneX - this.targetLaneX) * 0.16,
      10,
      rawDt
    );

    // Running limb swing
    const runActive = this.phase !== 'PHASE_3' || this.gateOpening;
    const stride = runActive && this.playerY < 0.1 && !isSliding ? Math.sin(this.elapsed * 16) * 0.72 : 0;
    this.leftLeg.rotation.x = stride;
    this.rightLeg.rotation.x = -stride;
    this.leftArm.rotation.x = -stride * 0.85;
    this.rightArm.rotation.x = stride * 0.85;

    this.thrusterFlame.visible = this.dashTimer > 0 || this.nitroTimer > 0 || this.combo >= 3;
    if (this.thrusterFlame.visible) {
      this.thrusterFlame.scale.setScalar(0.85 + Math.random() * 0.4);
    }

    // Contact shadow & audio-reactive voice ring
    const shadowScale = Math.max(0.42, 1 - this.playerY * 0.14);
    this.contactShadow.scale.setScalar(shadowScale);
    this.audioRing.scale.setScalar(0.95 + micLevel * 0.75 + (this.combo >= 3 ? 0.2 : 0));
    this.shieldBubble.visible = this.shieldFlashTimer > 0;

    // Dynamic Third-Person Temple Run Camera Choreography (smooth damping + FOV surge)
    const targetFov = this.nitroTimer > 0 ? 74 : this.dashTimer > 0 ? 68 : this.phase === 'PHASE_3' ? 56 : 62;
    this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 7, rawDt);
    this.camera.updateProjectionMatrix();

    const shakeX = this.shakeTime > 0 ? (Math.random() - 0.5) * this.shakeIntensity * 2 : 0;
    const shakeY = this.shakeTime > 0 ? (Math.random() - 0.5) * this.shakeIntensity * 2 : 0;
    const camTargetX = this.phase === 'PHASE_3' ? 2.4 : this.playerLaneX * 0.58;
    const camTargetY = this.phase === 'PHASE_3' ? 3.8 : 4.85 + this.playerY * 0.25;
    const camTargetZ = this.phase === 'PHASE_2' ? 9.4 : this.phase === 'PHASE_3' ? 7.4 : 8.1;

    this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, camTargetX, 6, rawDt) + shakeX;
    this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, camTargetY, 6, rawDt) + shakeY;
    this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, camTargetZ, 5, rawDt);
    this.camera.lookAt(this.playerLaneX * 0.35, 1.85, this.phase === 'PHASE_3' ? -12 : -15);

    // Phase-specific logic
    if (this.phase === 'PHASE_1') {
      this.updatePhase1(dt);
    } else if (this.phase === 'PHASE_2') {
      this.updatePhase2(dt);
    } else if (this.phase === 'PHASE_3') {
      this.updatePhase3(rawDt);
    }

    // Update 3D Burst Particles
    for (let i = 0; i < this.maxParticles; i++) {
      const p = this.particles[i];
      if (!p || p.life <= 0) {
        _dummyObj.scale.set(0, 0, 0);
        _dummyObj.updateMatrix();
        this.particleMesh.setMatrixAt(i, _dummyObj.matrix);
        continue;
      }
      p.life -= rawDt;
      p.x += p.vx * rawDt;
      p.y += p.vy * rawDt;
      p.z += p.vz * rawDt;
      p.vy -= 14 * rawDt;
      const sc = Math.max(0, p.life / p.maxLife);
      _dummyObj.position.set(p.x, Math.max(0.1, p.y), p.z);
      _dummyObj.rotation.set(this.elapsed * 6, this.elapsed * 4, 0);
      _dummyObj.scale.setScalar(sc);
      _dummyObj.updateMatrix();
      this.particleMesh.setMatrixAt(i, _dummyObj.matrix);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
  }

  private updatePhase1(dt: number): void {
    this.spawnCooldown -= dt;
    const hasAhead = this.obstacles.some((o) => !o.cleared && o.z < -8);

    if (this.nextVocabIdx < this.vocabQueue.length && this.spawnCooldown <= 0 && !hasAhead) {
      const vocab = this.vocabQueue[this.nextVocabIdx];
      this.nextVocabIdx += 1;
      const laneX = LANE_POSITIONS[this.nextVocabIdx % LANE_POSITIONS.length];
      const mesh = this.buildObstacleMesh(vocab.obstacle);
      mesh.position.set(laneX, 0, -64);
      this.scene.add(mesh);

      this.obstacles.push({
        id: this.obstacleSeq++,
        vocab,
        laneX,
        z: -64,
        kind: vocab.obstacle,
        mesh,
        cleared: false,
        hitCoach: false,
        spawnedAt: performance.now(),
      });
      this.spawnCooldown = this.speedMultiplier > 1.1 ? 1.85 : 2.3;
      this.selectNextActiveObstacle();
    }

    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      const obs = this.obstacles[i];
      obs.z += this.worldSpeed * dt;
      obs.mesh.position.z = obs.z;

      // Spin rolling boulders forward toward runner
      if (obs.kind === 'boulder') {
        const rock = obs.mesh.getObjectByName('spinRock');
        if (rock) rock.rotation.x += dt * 4.5;
      }

      // Collision trigger -> Bullet-time Slow-Mo + Pronunciation Coach
      if (!obs.cleared && !obs.hitCoach && obs.z >= -1.4 && obs.z <= 1.2) {
        obs.hitCoach = true;
        this.slowMoActive = true;
        this.shieldFlashTimer = 0.85;
        this.triggerShake(0.24, 0.35);
        this.spawnBurst(this.playerLaneX, 1.4, 0, 20);
        this.callbacks.onCoachNeeded(obs.vocab, obs.id);
      }

      if (obs.z > 12) {
        this.scene.remove(obs.mesh);
        this.obstacles.splice(i, 1);
      }
    }

    // Project active approaching obstacle into 2D screen space for razor-sharp DOM Word Card
    const active = this.obstacles.find((o) => o.id === this.activeObstacleId && !o.cleared);
    if (active && this.callbacks.onProjectedPrompt) {
      _projVec.set(active.laneX, 3.05, active.z);
      _projVec.project(this.camera);
      const screenX = Math.max(18, Math.min(82, (_projVec.x * 0.5 + 0.5) * 100));
      const screenY = Math.max(20, Math.min(62, (-_projVec.y * 0.5 + 0.5) * 100));
      const distFactor = Math.max(0.74, Math.min(1.12, 0.74 + ((active.z + 64) / 64) * 0.38));
      this.callbacks.onProjectedPrompt({
        id: active.id,
        vocab: active.vocab,
        screenX,
        screenY,
        scale: distFactor,
        visible: _projVec.z < 1,
      });
    } else if (!active) {
      this.callbacks.onProjectedPrompt?.(null);
    }

    if (
      !this.phase1Finished &&
      this.nextVocabIdx >= this.vocabQueue.length &&
      this.obstacles.every((o) => o.cleared && o.z > 2)
    ) {
      this.phase1Finished = true;
      this.callbacks.onProjectedPrompt?.(null);
      this.callbacks.onPhase1Complete();
    }
  }

  private updatePhase2(dt: number): void {
    // Animate menacing 3D Pursuer chasing behind the runner
    if (this.nitroTimer <= 0) {
      this.pursuerZ = Math.max(3.1, this.pursuerZ - 0.55 * dt);
    }
    this.pursuerGroup.position.set(
      THREE.MathUtils.damp(this.pursuerGroup.position.x, this.playerLaneX * 0.8, 4, dt),
      0.2 + Math.sin(this.elapsed * 5) * 0.25,
      this.pursuerZ
    );
    this.pursuerGroup.rotation.y += dt * 3.5;

    // Spawn spinning 3D Energy Gems along lanes
    this.gemSpawnTimer -= dt;
    if (this.gemSpawnTimer <= 0) {
      this.gemSpawnTimer = 0.24;
      const gemMesh = new THREE.Mesh(this.gemGeo, this.gemMat);
      const laneX = this.targetLaneX;
      gemMesh.position.set(laneX, 1.15, -56);
      this.scene.add(gemMesh);
      this.gems.push({ mesh: gemMesh, laneX, z: -56, collected: false });
    }

    for (let i = this.gems.length - 1; i >= 0; i--) {
      const g = this.gems[i];
      g.z += this.worldSpeed * dt;
      g.mesh.position.z = g.z;
      g.mesh.rotation.y += dt * 4.5;
      g.mesh.position.y = 1.15 + Math.sin(this.elapsed * 6 + i) * 0.18;

      if (!g.collected && Math.abs(g.z) < 1.5 && Math.abs(g.laneX - this.playerLaneX) < 2.2) {
        g.collected = true;
        this.spawnBurst(g.laneX, 1.2, 0, 8);
        this.callbacks.onScoreDelta(25, 'gem');
      }

      if (g.collected || g.z > 8) {
        this.scene.remove(g.mesh);
        this.gems.splice(i, 1);
      }
    }
  }

  private updatePhase3(rawDt: number): void {
    if (this.gateOpening) {
      this.gateOpenProgress = Math.min(1, this.gateOpenProgress + rawDt * 1.1);
      this.gateLeftCurtain.position.x = -1.42 - this.gateOpenProgress * 2.7;
      this.gateRightCurtain.position.x = 1.42 + this.gateOpenProgress * 2.7;
      this.playerRoot.position.z = -this.gateOpenProgress * 11;
    }
  }

  public destroy(): void {
    this.destroyed = true;
    window.cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);

    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      if (mesh.material) {
        if (Array.isArray(mesh.material)) {
          mesh.material.forEach((m) => m.dispose());
        } else {
          mesh.material.dispose();
        }
      }
    });
    this.envMap?.dispose();
    this.roadTexture.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
