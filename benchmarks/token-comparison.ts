import { encodingForModel } from "js-tiktoken";

const enc = encodingForModel("gpt-4o");

interface TaskComparison {
  name: string;
  html6: string;
  html6Shorthand: string;
  threejs: string;
  aframe: string;
}

const TASKS: TaskComparison[] = [
  {
    name: "Task 1: Golden-hour arrival shot with rigged actor, walk, dolly-in & dialogue",
    html6: `<h6-film id="arrival" fps="24" width="1920" height="1080" class="theme-anime">
  <h6-scene id="s1" duration="10s">
    <h6-layer kind="world">
      <h6-world src="asset:village@1"></h6-world>
      <h6-actor id="hero" src="asset:hero@1" position="0 0 2"></h6-actor>
    </h6-layer>
    <h6-light class="light-golden-hour shadow-soft"></h6-light>
    <h6-camera id="cam" target="hero" class="lens-50 shot-medium"></h6-camera>
    <h6-timeline>
      <h6-action target="hero" clip="walk" start="0s" end="4s" move-to="0 0 0"></h6-action>
      <h6-shot camera="cam" start="0s" end="10s" class="move-dolly-in"></h6-shot>
      <h6-dialogue actor="hero" start="5s" end="8s" src="asset:line01@1">I am home.</h6-dialogue>
    </h6-timeline>
    <h6-layer kind="overlay"><h6-subtitle class="subtitle-bottom"></h6-subtitle></h6-layer>
  </h6-scene>
</h6-film>`,
    html6Shorthand: `<film id="arrival" fps="24" width="1920" height="1080" class="theme-anime">
  <scene id="s1" duration="10s">
    <layer kind="world">
      <world src="asset:village@1" />
      <actor id="hero" src="asset:hero@1" position="0 0 2" />
    </layer>
    <light class="light-golden-hour shadow-soft" />
    <camera id="cam" target="hero" class="lens-50 shot-medium" />
    <timeline>
      <action target="hero" clip="walk" start="0s" end="4s" move-to="0 0 0" />
      <shot camera="cam" start="0s" end="10s" class="move-dolly-in" />
      <dialogue actor="hero" start="5s" end="8s" src="asset:line01@1">I am home.</dialogue>
    </timeline>
    <layer kind="overlay"><subtitle class="subtitle-bottom" /></layer>
  </scene>
</film>`,
    threejs: `import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
const width = 1920, height = 1080, fps = 24, totalFrames = 240;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(width, height);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#3b82d6');
scene.fog = new THREE.FogExp2('#f2d6c4', 0.008);
const sensorWidth = 36, focalLength = 50;
const hfov = 2 * Math.atan(sensorWidth / (2 * focalLength));
const vfov = (2 * Math.atan(Math.tan(hfov / 2) / (width / height)) * 180) / Math.PI;
const camera = new THREE.PerspectiveCamera(vfov, width / height, 0.1, 500);
const hemi = new THREE.HemisphereLight('#3b82d6', '#9884b8', 0.75);
scene.add(hemi);
const sun = new THREE.DirectionalLight('#ffcf96', 1.35);
sun.position.set(14, 5.5, 9);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
scene.add(sun);
const loader = new GLTFLoader();
const villageGltf = await loader.loadAsync('./assets/village.glb');
const heroGltf = await loader.loadAsync('./assets/hero.glb');
const toonRamp = new THREE.DataTexture(new Uint8Array([80,80,80,255,170,170,170,255,255,255,255,255]), 3, 1);
toonRamp.minFilter = THREE.NearestFilter; toonRamp.magFilter = THREE.NearestFilter; toonRamp.needsUpdate = true;
for (const root of [villageGltf.scene, heroGltf.scene]) {
  root.traverse((o) => {
    if (o.isMesh) {
      o.material = new THREE.MeshToonMaterial({ color: o.material.color, gradientMap: toonRamp });
      o.castShadow = true; o.receiveShadow = true;
    }
  });
}
scene.add(villageGltf.scene);
const hero = heroGltf.scene;
hero.position.set(0, 0, 2);
scene.add(hero);
const mixer = new THREE.AnimationMixer(hero);
const walkClip = THREE.AnimationClip.findByName(heroGltf.animations, 'walk');
const walkAction = mixer.clipAction(walkClip);
const subtitleEl = document.createElement('div');
subtitleEl.style.cssText = 'position:fixed;bottom:5%;left:6%;right:6%;text-align:center;color:#fff;font:600 28px sans-serif;';
document.body.appendChild(subtitleEl);
export function renderFrame(frame) {
  const t = frame / fps;
  const walkT = Math.min(1, t / 4);
  const easedWalk = walkT * walkT * (3 - 2 * walkT);
  hero.position.set(0, 0, 2 * (1 - easedWalk));
  mixer.stopAllAction();
  if (t < 4) { walkAction.reset().play(); mixer.setTime(t); }
  const dollyT = Math.min(1, frame / (totalFrames - 1));
  const easedDolly = dollyT * dollyT * (3 - 2 * dollyT);
  const zDist = 4.2 * (1 - 0.32 * easedDolly);
  camera.position.set(hero.position.x + 0.4, 1.3, hero.position.z + zDist);
  camera.lookAt(hero.position.x, 1.18, hero.position.z);
  subtitleEl.textContent = (t >= 5 && t < 8) ? 'I am home.' : '';
  renderer.render(scene, camera);
}`,
    aframe: `<a-scene shadow="type: pcfsoft" fog="type: exponential; color: #f2d6c4; density: 0.008" background="color: #3b82d6">
  <a-assets>
    <a-asset-item id="village-glb" src="./assets/village.glb"></a-asset-item>
    <a-asset-item id="hero-glb" src="./assets/hero.glb"></a-asset-item>
    <audio id="line01" src="./audio/line01.wav"></audio>
  </a-assets>
  <a-entity gltf-model="#village-glb" shadow="cast: true; receive: true"></a-entity>
  <a-entity id="hero" gltf-model="#hero-glb" position="0 0 2"
    animation-mixer="clip: walk; loop: repeat"
    animation="property: position; to: 0 0 0; dur: 4000; easing: easeInOutQuad"></a-entity>
  <a-entity light="type: hemisphere; color: #3b82d6; groundColor: #9884b8; intensity: 0.75"></a-entity>
  <a-entity light="type: directional; color: #ffcf96; intensity: 1.35; castShadow: true" position="14 5.5 9"></a-entity>
  <a-entity id="rig" position="0.4 1.3 6.2" animation="property: position; to: 0.4 1.2 2.85; dur: 10000; easing: easeInOutQuad">
    <a-camera fov="27" near="0.1" far="500"></a-camera>
  </a-entity>
  <a-entity sound="src: #line01; autoplay: false"></a-entity>
</a-scene>
<script>
  const sub = document.getElementById('subtitle');
  function seekFrame(n) { const t = n / 24; sub.textContent = t >= 5 && t < 8 ? 'I am home.' : ''; }
</script>`
  },
  {
    name: "Task 2: Two-actor dialogue with over-shoulder & close-up shot cutting",
    html6: `<h6-film id="dialogue" fps="24" width="1920" height="1080" class="theme-semiflat">
  <h6-scene id="s1" duration="12s">
    <h6-layer kind="world">
      <h6-world src="asset:village@1"></h6-world>
      <h6-actor id="a" src="asset:hero@1" position="-0.8 0 0" rotation="0 75 0" look-at="b"></h6-actor>
      <h6-actor id="b" src="asset:companion@1" position="0.8 0 0" rotation="0 -75 0" look-at="a"></h6-actor>
    </h6-layer>
    <h6-light class="light-studio"></h6-light>
    <h6-camera id="c1" target="b" secondary-target="a" class="lens-50 shot-ots"></h6-camera>
    <h6-camera id="c2" target="a" class="lens-85 shot-closeup"></h6-camera>
    <h6-timeline>
      <h6-shot camera="c1" start="0s" end="6s" class="move-static"></h6-shot>
      <h6-shot camera="c2" start="6s" end="12s" class="move-dolly-in"></h6-shot>
      <h6-dialogue actor="b" start="1s" end="5s" src="asset:line02@1">Welcome back.</h6-dialogue>
      <h6-dialogue actor="a" start="6.5s" end="11s" src="asset:line03@1">Good to see you.</h6-dialogue>
    </h6-timeline>
    <h6-layer kind="overlay"><h6-subtitle class="subtitle-cinema"></h6-subtitle></h6-layer>
  </h6-scene>
</h6-film>`,
    html6Shorthand: `<film id="dialogue" fps="24" width="1920" height="1080" class="theme-semiflat">
  <scene id="s1" duration="12s">
    <layer kind="world">
      <world src="asset:village@1" />
      <actor id="a" src="asset:hero@1" position="-0.8 0 0" rotation="0 75 0" look-at="b" />
      <actor id="b" src="asset:companion@1" position="0.8 0 0" rotation="0 -75 0" look-at="a" />
    </layer>
    <light class="light-studio" />
    <camera id="c1" target="b" secondary-target="a" class="lens-50 shot-ots" />
    <camera id="c2" target="a" class="lens-85 shot-closeup" />
    <timeline>
      <shot camera="c1" start="0s" end="6s" class="move-static" />
      <shot camera="c2" start="6s" end="12s" class="move-dolly-in" />
      <dialogue actor="b" start="1s" end="5s" src="asset:line02@1">Welcome back.</dialogue>
      <dialogue actor="a" start="6.5s" end="11s" src="asset:line03@1">Good to see you.</dialogue>
    </timeline>
    <layer kind="overlay"><subtitle class="subtitle-cinema" /></layer>
  </scene>
</film>`,
    threejs: `import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
const width = 1920, height = 1080, fps = 24;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(width, height);
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
scene.background = new THREE.Color('#6ca6e8');
const key = new THREE.DirectionalLight('#ffffff', 1.1); key.position.set(8, 12, 8); key.castShadow = true; scene.add(key);
const fill = new THREE.HemisphereLight('#6ca6e8', '#9bb6d4', 0.75); scene.add(fill);
const loader = new GLTFLoader();
const [v, a, b] = await Promise.all([loader.loadAsync('./village.glb'), loader.loadAsync('./hero.glb'), loader.loadAsync('./companion.glb')]);
scene.add(v.scene, a.scene, b.scene);
a.scene.position.set(-0.8, 0, 0); a.scene.rotation.y = (75 * Math.PI) / 180;
b.scene.position.set(0.8, 0, 0); b.scene.rotation.y = (-75 * Math.PI) / 180;
const cam = new THREE.PerspectiveCamera(27, width / height, 0.1, 500);
function vfovFromLens(mm) { const h = 2 * Math.atan(36 / (2 * mm)); return (2 * Math.atan(Math.tan(h / 2) / (width / height)) * 180) / Math.PI; }
const lines = [{ start: 1, end: 5, text: 'Welcome back.' }, { start: 6.5, end: 11, text: 'Good to see you.' }];
export function renderFrame(frame) {
  const t = frame / fps;
  if (t < 6) {
    cam.fov = vfovFromLens(50);
    cam.position.set(-1.95, 1.5, 0.52);
    cam.lookAt(0.8, 1.35, 0);
  } else {
    cam.fov = vfovFromLens(85);
    const p = Math.min(1, (t - 6) / 6);
    const ease = p * p * (3 - 2 * p);
    const dist = 1.9 * (1 - 0.32 * ease);
    cam.position.set(-0.8 + 0.12, 1.48, dist);
    cam.lookAt(-0.8, 1.48, 0);
  }
  cam.updateProjectionMatrix();
  const activeLine = lines.find((l) => t >= l.start && t < l.end);
  document.getElementById('sub').textContent = activeLine ? activeLine.text : '';
  renderer.render(scene, cam);
}`,
    aframe: `<a-scene background="color: #6ca6e8">
  <a-assets>
    <a-asset-item id="v" src="./village.glb"></a-asset-item>
    <a-asset-item id="a" src="./hero.glb"></a-asset-item>
    <a-asset-item id="b" src="./companion.glb"></a-asset-item>
  </a-assets>
  <a-entity gltf-model="#v"></a-entity>
  <a-entity id="actorA" gltf-model="#a" position="-0.8 0 0" rotation="0 75 0"></a-entity>
  <a-entity id="actorB" gltf-model="#b" position="0.8 0 0" rotation="0 -75 0"></a-entity>
  <a-entity light="type: directional; intensity: 1.1" position="8 12 8"></a-entity>
  <a-camera id="c1" active="true" position="-1.95 1.5 0.52" fov="27"></a-camera>
  <a-camera id="c2" active="false" position="-0.68 1.48 1.9" fov="16"></a-camera>
</a-scene>
<script>
  function seekFrame(n) {
    const t = n / 24;
    document.getElementById('c1').setAttribute('camera', 'active', t < 6);
    document.getElementById('c2').setAttribute('camera', 'active', t >= 6);
  }
</script>`
  }
];

let totalH6 = 0;
let totalShort = 0;
let totalThree = 0;
let totalAframe = 0;

console.log("HTML6 Token Efficiency Benchmark (Fixed Tokenizer: js-tiktoken gpt-4o / o200k_base)");
console.log("==================================================================================");

for (const task of TASKS) {
  const h6 = enc.encode(task.html6).length;
  const sh = enc.encode(task.html6Shorthand).length;
  const th = enc.encode(task.threejs).length;
  const af = enc.encode(task.aframe).length;
  totalH6 += h6;
  totalShort += sh;
  totalThree += th;
  totalAframe += af;
  console.log(`\n${task.name}`);
  console.log(`  HTML6 (standard h6-*): ${h6} tokens (${(((th - h6) / th) * 100).toFixed(1)}% vs Three.js)`);
  console.log(`  HTML6 (shorthand):     ${sh} tokens (${(((th - sh) / th) * 100).toFixed(1)}% vs Three.js)`);
  console.log(`  Three.js:              ${th} tokens`);
  console.log(`  A-Frame:               ${af} tokens`);
}

console.log("\nOverall Measured Totals:");
console.log(`  HTML6 (standard):  ${totalH6} tokens -> ${(((totalThree - totalH6) / totalThree) * 100).toFixed(1)}% reduction vs Three.js`);
console.log(`  HTML6 (shorthand): ${totalShort} tokens -> ${(((totalThree - totalShort) / totalThree) * 100).toFixed(1)}% reduction vs Three.js (Spec target: 60%)`);
console.log(`  A-Frame:           ${totalAframe} tokens`);
