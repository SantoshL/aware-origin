import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

// --- Constants & Global State ---
const CMH_PLANCK_PERCENT = 0.0000001;
const MAX_DISPLAY_DIST = 15.0;
const GLOW_LAYER = 1;
const DEFAULT_CAMERA_POS = new THREE.Vector3(0, 0, 8);
const bloomLayer = new THREE.Layers();
bloomLayer.set(GLOW_LAYER);

const darkMaterial = new THREE.MeshBasicMaterial({ color: 'black' });
const materials = {};

let scene, camera, renderer, controls, bloomComposer, finalComposer;
let eyeGroup, worldMousePos = new THREE.Vector3();
let phase = 'onboarding';

let boundaryPoints = [];
let boundaryLine, boundaryPlane;
let polyhedron;
let glowObject = null;

let morphState = {
  polyhedronIndex: -1,
  subdivisions: 0,
  baseGeometries: [
    () => new THREE.TetrahedronGeometry(2, 0),
    () => new THREE.OctahedronGeometry(2.5, 0),
    () => new THREE.DodecahedronGeometry(3, 0),
    () => new THREE.IcosahedronGeometry(3.5, 0)
  ],
  baseNames: ["Tetrahedron", "Octahedron", "Dodecahedron", "Icosahedron"]
};

let contextText, deltaValueText, resetViewBtn;

// --- Special Conditions State ---
let lastClickTime = 0;
let specialMessageTimeout;
let inactivityTimer;
const INACTIVITY_TIMEOUT = 15000;
let isObserverInside = false;

function main() {
  init();
}

function init() {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
  camera.position.copy(DEFAULT_CAMERA_POS);

  renderer = new THREE.WebGLRenderer({ canvas: document.querySelector('#canvas'), alpha: true, antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setClearColor(0x050505, 1);
  renderer.toneMapping = THREE.ReinhardToneMapping;

  const renderPass = new RenderPass(scene, camera);
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 1.2, 0.5, 0.5);
  bloomPass.threshold = 0;
  bloomPass.strength = 1.5;
  bloomPass.radius = 0.4;

  bloomComposer = new EffectComposer(renderer);
  bloomComposer.renderToScreen = false;
  bloomComposer.addPass(renderPass);
  bloomComposer.addPass(bloomPass);

  const mixPass = new ShaderPass(
    new THREE.ShaderMaterial({
      uniforms: { baseTexture: { value: null }, bloomTexture: { value: bloomComposer.renderTarget2.texture } },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`,
      fragmentShader: `uniform sampler2D baseTexture; uniform sampler2D bloomTexture; varying vec2 vUv; void main() { gl_FragColor = ( texture2D( baseTexture, vUv ) + vec4( 1.0 ) * texture2D( bloomTexture, vUv ) ); }`,
      defines: {}
    }), 'baseTexture'
  );
  mixPass.needsSwap = true;

  const outputPass = new OutputPass();
  finalComposer = new EffectComposer(renderer);
  finalComposer.addPass(renderPass);
  finalComposer.addPass(mixPass);
  finalComposer.addPass(outputPass);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.minDistance = 0.1;
  controls.maxDistance = 40;

  contextText = document.getElementById('context-text');
  deltaValueText = document.getElementById('delta-value');
  resetViewBtn = document.getElementById('reset-view-btn');

  createObserver();
  createBoundaryElements();
  addEventListeners();
  animate();
}

function createObserver() {
  eyeGroup = new THREE.Group();
  const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.15, 32, 32), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  const iris = new THREE.Mesh(new THREE.CircleGeometry(0.08, 32), new THREE.MeshBasicMaterial({ color: 0x664229, side: THREE.DoubleSide }));
  iris.position.z = 0.151;
  const pupil = new THREE.Mesh(new THREE.CircleGeometry(0.04, 32), new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.DoubleSide }));
  pupil.position.z = 0.152;
  eyeGroup.add(sclera, iris, pupil);
  eyeGroup.visible = false;
  scene.add(eyeGroup);
}

function createBoundaryElements() {
  const pointMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const pointGeo = new THREE.SphereGeometry(0.075, 32, 32);
  const originDot = new THREE.Mesh(pointGeo, pointMat);
  boundaryPoints.push(originDot);
  scene.add(originDot);
}

function addEventListeners() {
  const onboardingButtons = document.querySelectorAll('#onboarding-overlay button');
  onboardingButtons.forEach(button => {
    button.addEventListener('click', () => {
      const currentStep = button.closest('.onboarding-step');
      if (!currentStep) return;
      currentStep.classList.remove('active');
      const nextStep = currentStep.nextElementSibling;
      if (nextStep && nextStep.classList.contains('onboarding-step')) {
        nextStep.classList.add('active');
      } else {
        const overlay = document.getElementById('onboarding-overlay');
        overlay.classList.add('hidden');
        document.getElementById('footer').style.opacity = 1;
        document.getElementById('info-display').style.display = 'block';
        eyeGroup.visible = true;
        setPhase('probing');
      }
    });
  });

  resetViewBtn.addEventListener('click', () => {
    camera.position.copy(DEFAULT_CAMERA_POS);
    controls.target.set(0, 0, 0);
  });

  window.addEventListener('click', handleSceneClick);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('resize', onWindowResize);
}

function setPhase(newPhase) {
  phase = newPhase;
  isObserverInside = false;
  resetInactivityTimer();
}

function resetInactivityTimer() {
  clearTimeout(inactivityTimer);
  if (phase === 'onboarding') return;
  inactivityTimer = setTimeout(() => {
    showSpecialMessage("No input detected. Beginning automatic evolution...", 4000);
    setTimeout(autoAdvance, 4000);
  }, INACTIVITY_TIMEOUT);
}

function autoAdvance() {
  const randomPos = new THREE.Vector3((Math.random() - 0.5) * 5, (Math.random() - 0.5) * 5, 0);
  handleSceneClick({ target: document.body }, randomPos);
}

function handleSceneClick(event, overridePos) {
  if (phase === 'onboarding' || event.target.tagName === 'BUTTON') return;
  const now = Date.now();
  if (now - lastClickTime < 1500) {
    showSpecialMessage("Patience. Allow the new form to settle.", 2000);
    return;
  }
  lastClickTime = now;
  const clickPos = overridePos || worldMousePos;
  if (phase === 'probing') {
    setPhase('drawing');
    const newPoint = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 16), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    newPoint.position.copy(clickPos);
    boundaryPoints.push(newPoint);
    scene.add(newPoint);
    const lineGeo = new THREE.BufferGeometry().setFromPoints([boundaryPoints[0].position, boundaryPoints[1].position]);
    boundaryLine = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0x3b82f6 }));
    scene.add(boundaryLine);
  } else if (phase === 'drawing') {
    setPhase('folding');
    const newPoint = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 16), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    newPoint.position.copy(clickPos);
    boundaryPoints.push(newPoint);
    scene.add(newPoint);
    const planeGeo = new THREE.BufferGeometry().setFromPoints([boundaryPoints[0].position, boundaryPoints[1].position, boundaryPoints[2].position]);
    boundaryPlane = new THREE.LineLoop(planeGeo, new THREE.LineBasicMaterial({ color: 0x3b82f6 }));
    scene.add(boundaryPlane);
    scene.remove(boundaryLine);
    boundaryLine = null;
  } else if (phase === 'folding') {
    setPhase('morphing');
    boundaryPoints.forEach(p => scene.remove(p));
    scene.remove(boundaryPlane);
    boundaryPoints = []; boundaryPlane = null;
    createNewPolyhedron(clickPos);
  } else if (phase === 'morphing' || phase === 'evolving') {
    setPhase('evolving');
    createNewPolyhedron(clickPos);
  }
}

function onMouseMove(event) {
  const mouseVector = new THREE.Vector2((event.clientX / window.innerWidth) * 2 - 1, -(event.clientY / window.innerHeight) * 2 + 1);
  if (!eyeGroup.visible) return;
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(mouseVector, camera);
  raycaster.ray.intersectPlane(plane, worldMousePos);
  eyeGroup.position.copy(worldMousePos);
  resetInactivityTimer();
}

function animate() {
  requestAnimationFrame(animate);

  controls.update();

  if (boundaryPlane) {
    boundaryPlane.rotation.x += 0.002;
    boundaryPlane.rotation.y += 0.001;
  }
  if (polyhedron) {
    polyhedron.rotation.y += 0.001;
    polyhedron.rotation.x += 0.0007;
  }

  updateDeltaCMH();
  render();
}

function render() {
  scene.traverse(darkenNonBloomed);
  bloomComposer.render();
  scene.traverse(restoreMaterial);
  finalComposer.render();
}

function darkenNonBloomed(obj) {
  if ((obj.isMesh || obj.isLine) && bloomLayer.test(obj.layers) === false) {
    materials[obj.uuid] = obj.material;
    obj.material = darkMaterial;
  }
}

function restoreMaterial(obj) {
  if (materials[obj.uuid]) {
    obj.material = materials[obj.uuid];
    delete materials[obj.uuid];
  }
}

function createNewPolyhedron(clickPos) {
  if (polyhedron) scene.remove(polyhedron);
  if (morphState.polyhedronIndex < morphState.baseGeometries.length - 1) {
    morphState.polyhedronIndex++;
    morphState.subdivisions = 0;
  } else {
    morphState.subdivisions++;
  }
  let geometry;
  if (morphState.subdivisions > 0) {
    geometry = new THREE.IcosahedronGeometry(3.5, morphState.subdivisions);
  } else {
    geometry = morphState.baseGeometries[morphState.polyhedronIndex]();
  }
  const material = new THREE.MeshBasicMaterial({ color: 0xaaaaaa, wireframe: true, transparent: true, opacity: 0.25 });
  polyhedron = new THREE.Mesh(geometry, material);
  const firstVertex = new THREE.Vector3().fromBufferAttribute(polyhedron.geometry.attributes.position, 0);
  polyhedron.position.copy(clickPos).sub(firstVertex);
  scene.add(polyhedron);
}

function showSpecialMessage(message, duration) {
  clearTimeout(specialMessageTimeout);
  contextText.textContent = message;
  specialMessageTimeout = setTimeout(() => {
    updateDeltaCMH(true);
  }, duration);
}

function updateDeltaCMH(forceUpdate = false) {
  if ((phase === 'onboarding' || !eyeGroup.visible) && !forceUpdate) return;

  let minDist = Infinity;
  let lookAtTarget = new THREE.Vector3();
  let closestElement = null;
  if (glowObject) scene.remove(glowObject);
  glowObject = null;

  let currentPhaseText = "";

  switch (phase) {
    case 'probing':
      currentPhaseText = "Observing the first distinction. Click to draw a line and create the first dimension of meaning.";
      minDist = eyeGroup.position.distanceTo(boundaryPoints[0].position);
      lookAtTarget.copy(boundaryPoints[0].position);
      closestElement = { type: 'vertex', point: boundaryPoints[0].position, distance: minDist };
      break;
    case 'drawing':
      currentPhaseText = "A line connects two points. Meaning now has a length, but no depth. Click to fold this line into a plane.";
      if (!boundaryLine) break;
      const line = new THREE.Line3(boundaryPoints[0].position, boundaryPoints[1].position);
      line.closestPointToPoint(eyeGroup.position, true, lookAtTarget);
      minDist = eyeGroup.position.distanceTo(lookAtTarget);
      closestElement = { type: 'edge', data: line, distance: minDist };
      break;
    case 'folding':
      currentPhaseText = "A plane defines a surface. It has area, but no volume. Click to inflate this surface into the third dimension.";
      if (!boundaryPlane) break;
      const p = boundaryPlane.geometry.attributes.position;
      const edges = [
        new THREE.Line3(new THREE.Vector3().fromBufferAttribute(p, 0), new THREE.Vector3().fromBufferAttribute(p, 1)),
        new THREE.Line3(new THREE.Vector3().fromBufferAttribute(p, 1), new THREE.Vector3().fromBufferAttribute(p, 2)),
        new THREE.Line3(new THREE.Vector3().fromBufferAttribute(p, 2), new THREE.Vector3().fromBufferAttribute(p, 0))
      ];
      boundaryPlane.updateMatrixWorld();
      edges.forEach(edge => edge.applyMatrix4(boundaryPlane.matrixWorld));
      for (const edge of edges) {
        const tempPoint = new THREE.Vector3();
        edge.closestPointToPoint(eyeGroup.position, true, tempPoint);
        const dist = eyeGroup.position.distanceTo(tempPoint);
        if (dist < minDist) {
          minDist = dist;
          lookAtTarget.copy(tempPoint);
          closestElement = { type: 'edge', data: edge, distance: dist };
        }
      }
      break;
    case 'morphing':
    case 'evolving':
      if (!polyhedron) break;
      closestElement = findClosestPolyhedronElement(polyhedron, eyeGroup.position);
      if (closestElement) {
        minDist = closestElement.distance;
        lookAtTarget.copy(closestElement.point);
        const shapeIndex = morphState.polyhedronIndex;
        const shapeName = morphState.baseNames[shapeIndex];
        const subdivisions = morphState.subdivisions;
        if (subdivisions === 0) {
          currentPhaseText = `Observing the ${shapeName}, the first stable form of meaning. Click to evolve it.`;
          if (shapeIndex > 0) { currentPhaseText = `Observing the ${shapeName}. A more complex meaning emerges. Click to evolve.`; }
        } else {
          if (subdivisions < 5) { currentPhaseText = `Observing the Icosahedron. The form is becoming intricate. Click to evolve.`; }
          else if (subdivisions < 16) { currentPhaseText = `The boundary is becoming layered with meaning. Click to continue the recursion.`; }
          else { currentPhaseText = `The distinctions are blurring. The boundary is stabilizing into a coherent whole.`; }
        }
      }
      break;
  }

  if (contextText.textContent.indexOf("You are observing from within") === -1) {
    contextText.textContent = currentPhaseText;
  }

  if (closestElement) {
    updateGlowObject(closestElement);
  }
  eyeGroup.lookAt(lookAtTarget);
  let percentage = (minDist / MAX_DISPLAY_DIST) * 100;
  if (isNaN(percentage)) percentage = 0;
  percentage = Math.min(percentage, 100);

  if (percentage > 0 && percentage < 0.01) {
    showSpecialMessage("A moment of near-perfect clarity...", 2000);
  }

  if (polyhedron) {
    const observerDistFromCenter = eyeGroup.position.distanceTo(polyhedron.position);
    isObserverInside = observerDistFromCenter < minDist;

    if (isObserverInside) {
      resetViewBtn.style.display = 'block';
      if (contextText.textContent.indexOf("You are observing from within") === -1) {
        showSpecialMessage("You are observing from within. Use the button to return to the outside view.", 4000);
      }
    } else {
      resetViewBtn.style.display = 'none';
    }
  } else {
    resetViewBtn.style.display = 'none';
  }

  if (percentage < CMH_PLANCK_PERCENT && minDist > 0.0001) {
    percentage = CMH_PLANCK_PERCENT;
  } else if (minDist < 0.0001) {
    percentage = 0;
  }
  deltaValueText.textContent = `${percentage.toFixed(7)}%`;
}

function findClosestPolyhedronElement(mesh, targetPos) {
  const worldMatrix = mesh.matrixWorld;
  const vertices = mesh.geometry.attributes.position;
  const index = mesh.geometry.index;
  let closest = { distance: Infinity, point: new THREE.Vector3(), type: null, data: null };
  if (!vertices) return null;
  for (let i = 0; i < vertices.count; i++) {
    const p = new THREE.Vector3().fromBufferAttribute(vertices, i).applyMatrix4(worldMatrix);
    const dist = p.distanceTo(targetPos);
    if (dist < closest.distance) {
      closest.distance = dist;
      closest.point.copy(p);
      closest.type = 'vertex';
      closest.data = p;
    }
  }
  if (index) {
    for (let i = 0; i < index.count; i += 3) {
      const p1 = new THREE.Vector3().fromBufferAttribute(vertices, index.array[i]).applyMatrix4(worldMatrix);
      const p2 = new THREE.Vector3().fromBufferAttribute(vertices, index.array[i + 1]).applyMatrix4(worldMatrix);
      const p3 = new THREE.Vector3().fromBufferAttribute(vertices, index.array[i + 2]).applyMatrix4(worldMatrix);
      const edges = [new THREE.Line3(p1, p2), new THREE.Line3(p2, p3), new THREE.Line3(p3, p1)];
      for (const edge of edges) {
        const tempPoint = new THREE.Vector3();
        edge.closestPointToPoint(targetPos, true, tempPoint);
        const dist = tempPoint.distanceTo(targetPos);
        if (dist < closest.distance) {
          closest.distance = dist;
          closest.point.copy(tempPoint);
          closest.type = 'edge';
          closest.data = edge;
        }
      }
      const tri = new THREE.Triangle(p1, p2, p3);
      const tempPoint = new THREE.Vector3();
      tri.closestPointToPoint(targetPos, tempPoint);
      const dist = tempPoint.distanceTo(targetPos);
      if (dist < closest.distance) {
        closest.distance = dist;
        closest.point.copy(tempPoint);
        closest.type = 'face';
        closest.data = [p1, p2, p3];
      }
    }
  }
  return closest;
}

function updateGlowObject(element) {
  const glowColor = 0x4ade80;
  const opacity = THREE.MathUtils.mapLinear(element.distance, 0, 3, 1, 0);
  if (element.type === 'vertex') {
    const geo = new THREE.SphereGeometry(0.09, 16, 16);
    const mat = new THREE.MeshBasicMaterial({ color: glowColor, transparent: true, opacity: opacity });
    glowObject = new THREE.Mesh(geo, mat);
    glowObject.position.copy(element.point);
  } else if (element.type === 'edge') {
    const geo = new THREE.BufferGeometry().setFromPoints([element.data.start, element.data.end]);
    const mat = new THREE.LineBasicMaterial({ color: glowColor, transparent: true, opacity: opacity });
    glowObject = new THREE.Line(geo, mat);
  } else if (element.type === 'face') {
    const geo = new THREE.BufferGeometry().setFromPoints(element.data);
    geo.setIndex([0, 1, 2]);
    const mat = new THREE.MeshBasicMaterial({ color: glowColor, side: THREE.DoubleSide, transparent: true, opacity: opacity * 0.4 });
    glowObject = new THREE.Mesh(geo, mat);
  }
  if (glowObject) {
    glowObject.layers.enable(GLOW_LAYER);
    scene.add(glowObject);
  }
}

function onWindowResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  bloomComposer.setSize(window.innerWidth, window.innerHeight);
  finalComposer.setSize(window.innerWidth, window.innerHeight);
}

main();
