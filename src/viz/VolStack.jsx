/* 3D 特征堆叠视图（three.js）
   - pyramid 模式：每一层的特征图当成一块「切片」，沿深度斜向堆成一摞，形成特征金字塔；
   - channels 模式：把选中层的若干通道叠成多层「地形图」，激活值直接做高度位移。
   支持拖拽旋转 / 滚轮缩放 / 点选层，右侧可调堆叠间距与起伏幅度。 */
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';

const BG = 0x0a0e16;
const MILESTONE_KEYS = new Set(['input', 'm4', 'm6', 'm10', 'm16', 'm19', 'm22']);
const SELECTED_EMISSIVE = 0x21456f;
const HOVER_EMISSIVE = 0x152d4c;

function cameraDirection(preset) {
  if (preset === 'side') return new THREE.Vector3(1, 0.08, 0.02).normalize();
  if (preset === 'front') return new THREE.Vector3(0, 0.06, 1).normalize();
  return new THREE.Vector3(0.5, 0.3, 1).normalize();
}

function shouldShowLabel(key, opts, hoveredKey) {
  if (!opts.showLabels) return false;
  if (opts.mode !== 'pyramid') return true;
  if (opts.allLabels) return true;
  const milestones = opts.milestoneKeys || MILESTONE_KEYS;
  return milestones.has(key) || key === opts.selectedKey || key === hoveredKey;
}

function disposeObj(obj) {
  obj.traverse((o) => {
    if (o.isCSS2DObject && o.element && o.element.parentNode) o.element.parentNode.removeChild(o.element);
    if (o.geometry) o.geometry.dispose();
    if (o.material) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m.map) m.map.dispose();
        m.dispose();
      }
    }
  });
}

export default function VolStack({
  items, mode = 'pyramid', explode = 1, heightScale = 1,
  showLabels = true, selectedKey, onSelect, autoRotate = false, resetSignal = 0, skipEdges = [],
  milestoneKeys,
}) {
  const hostRef = useRef(null);
  const viewRef = useRef(null);
  const [hoveredKey, setHoveredKey] = useState(null);
  const [allLabels, setAllLabels] = useState(false);
  const [cameraPreset, setCameraPreset] = useState('iso');
  const milestoneSet = useMemo(() => {
    if (!milestoneKeys) return MILESTONE_KEYS;
    if (milestoneKeys instanceof Set) return milestoneKeys;
    return new Set(milestoneKeys);
  }, [milestoneKeys]);
  const optsRef = useRef({});
  optsRef.current = {
    explode, heightScale, showLabels, selectedKey, mode, skipEdges, allLabels,
    milestoneKeys: milestoneSet,
  };

  const sliceKeys = useMemo(() => new Set((items || []).map((item) => item.key)), [items]);
  const skipCount = useMemo(() => {
    if (mode !== 'pyramid' || !skipEdges.length || !sliceKeys.size) return 0;
    return skipEdges.filter((edge) => edge
      && edge.kind === 'skip'
      && edge.from !== edge.to
      && sliceKeys.has(edge.from)
      && sliceKeys.has(edge.to)).length;
  }, [mode, skipEdges, sliceKeys]);
  const visibleLabelCount = useMemo(() => {
    const list = items || [];
    if (!showLabels || !list.length) return 0;
    if (mode !== 'pyramid' || allLabels) return list.length;
    return list.filter((item) => milestoneSet.has(item.key)
      || item.key === selectedKey
      || item.key === hoveredKey).length;
  }, [items, mode, showLabels, allLabels, selectedKey, hoveredKey, milestoneSet]);

  useEffect(() => {
    if (hoveredKey && !sliceKeys.has(hoveredKey)) setHoveredKey(null);
  }, [hoveredKey, sliceKeys]);

  /* ---------- 初始化：场景 / 相机 / 渲染器 / 光照 / 控制器 ---------- */
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(BG);
    scene.fog = new THREE.Fog(BG, 60, 220);

    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 2000);
    camera.position.set(18, 16, 46);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.position = 'absolute';
    renderer.domElement.style.inset = '0';
    renderer.domElement.style.zIndex = '1';
    host.appendChild(renderer.domElement);

    const labelRenderer = new CSS2DRenderer();
    labelRenderer.domElement.style.position = 'absolute';
    labelRenderer.domElement.style.top = '0';
    labelRenderer.domElement.style.left = '0';
    labelRenderer.domElement.style.pointerEvents = 'none';
    labelRenderer.domElement.style.zIndex = '2';
    host.appendChild(labelRenderer.domElement);

    scene.add(new THREE.AmbientLight(0xffffff, 1.15));
    const key = new THREE.DirectionalLight(0xffffff, 2.0);
    key.position.set(12, 22, 16);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x66aaff, 1.1);
    rim.position.set(-16, -6, -14);
    scene.add(rim);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.09;
    controls.rotateSpeed = 0.75;
    controls.zoomSpeed = 0.9;
    controls.panSpeed = 0.7;

    const group = new THREE.Group();
    scene.add(group);

    const floor = new THREE.GridHelper(96, 48, 0x315f87, 0x1b324c);
    floor.material.transparent = true;
    floor.material.opacity = 0.17;
    floor.material.depthWrite = false;
    floor.position.y = -18;
    scene.add(floor);

    const view = {
      scene, camera, controls, renderer, labelRenderer, group, floor,
      meshes: [], skipGroup: null, skipFlows: [], raycaster: new THREE.Raycaster(),
      selectedKey: null, hoveredKey: null, cameraDir: cameraDirection('iso'), disposed: false,
    };
    viewRef.current = view;

    const resize = () => {
      const w = host.clientWidth || 1;
      const h = host.clientHeight || 1;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      labelRenderer.setSize(w, h);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    const clock = new THREE.Clock();
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const t = clock.getElapsedTime();
      controls.update();
      if (view.autoRotate) group.rotation.y += 0.0035;
      for (const flow of view.skipFlows) {
        const u = (t * flow.speed + flow.offset) % 1;
        flow.curve.getPointAt(u, flow.particle.position);
        flow.particle.material.opacity = 0.72 + 0.28 * Math.sin((t + flow.offset) * Math.PI * 4);
      }
      renderer.render(scene, camera);
      labelRenderer.render(scene, camera);
    };
    loop();

    const pickKey = (e) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      view.raycaster.setFromCamera(ndc, camera);
      const hits = view.raycaster.intersectObjects(view.meshes.map((m) => m.mesh), false);
      if (!hits.length) return null;
      const hit = view.meshes.find((m) => m.mesh === hits[0].object);
      return hit ? hit.key : null;
    };

    let down = null;
    const onDown = (e) => { down = { x: e.clientX, y: e.clientY }; };
    const onMove = (e) => {
      if (e.buttons) return;
      const next = pickKey(e);
      if (next === view.hoveredKey) return;
      view.hoveredKey = next;
      setHoveredKey(next);
      view.refreshSelection();
      view.refreshLabels();
    };
    const onLeave = () => {
      if (view.hoveredKey == null) return;
      view.hoveredKey = null;
      setHoveredKey(null);
      view.refreshSelection();
      view.refreshLabels();
    };
    const onUp = (e) => {
      const wasDown = down;
      down = null;
      if (!wasDown) return;
      if (Math.abs(e.clientX - wasDown.x) + Math.abs(e.clientY - wasDown.y) > 5) return;
      const key = pickKey(e);
      if (key && view.onSelect) view.onSelect(key);
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);
    renderer.domElement.addEventListener('pointermove', onMove);
    renderer.domElement.addEventListener('pointerleave', onLeave);

    view.autoRotate = false;
    view.refreshLabels = () => {
      const opts = optsRef.current;
      for (const m of view.meshes) {
        const label = m.mesh.userData.label;
        if (!label) continue;
        const show = shouldShowLabel(m.key, opts, view.hoveredKey);
        label.visible = show;
        if (label.element) {
          label.element.style.display = show ? '' : 'none';
          label.element.classList.toggle('is-selected', m.key === opts.selectedKey);
          label.element.classList.toggle('is-hovered', m.key === view.hoveredKey);
        }
      }
    };
    view.refreshSelection = () => {
      const selected = optsRef.current.selectedKey;
      for (const m of view.meshes) {
        const isSel = m.key === selected;
        const isHover = m.key === view.hoveredKey && !isSel;
        m.mesh.material.emissive.setHex(isSel ? SELECTED_EMISSIVE : isHover ? HOVER_EMISSIVE : 0x000000);
        m.mesh.renderOrder = isSel ? 2 : 0;
        if (m.border) m.border.visible = isSel;
        if (m.borderHalo) m.borderHalo.visible = isSel;
      }
    };
    view.updateFloor = () => {
      if (!view.meshes.length) return;
      let minY = Infinity;
      for (const m of view.meshes) {
        minY = Math.min(minY, m.mesh.position.y - (m.item.size || 4) / 2);
      }
      if (Number.isFinite(minY)) floor.position.y = minY - 2.6;
    };
    view.rebuildSkips = () => {
      if (view.skipGroup) {
        view.group.remove(view.skipGroup);
        disposeObj(view.skipGroup);
        view.skipGroup = null;
      }
      view.skipFlows = [];
      if (optsRef.current.mode !== 'pyramid' || !view.meshes.length) return;
      const byKey = new Map(view.meshes.map((m) => [m.key, m]));
      const list = optsRef.current.skipEdges || [];
      const groupSkips = new THREE.Group();
      groupSkips.renderOrder = 1;
      let edgeIndex = 0;
      for (const edge of list) {
        if (!edge || edge.kind !== 'skip' || edge.from === edge.to) continue;
        const from = byKey.get(edge.from);
        const to = byKey.get(edge.to);
        if (!from || !to) continue;
        const side = edgeIndex % 2 === 0 ? 1 : -1;
        const sa = (from.item.size || 4) / 2;
        const sb = (to.item.size || 4) / 2;
        const pa = from.mesh.position;
        const pb = to.mesh.position;
        const start = new THREE.Vector3(pa.x + side * (sa * 0.72 + 0.35), pa.y + sa + 0.32, pa.z + 0.02);
        const end = new THREE.Vector3(pb.x + side * (sb * 0.72 + 0.35), pb.y + sb + 0.32, pb.z + 0.02);
        const mid = start.clone().add(end).multiplyScalar(0.5);
        const span = start.distanceTo(end);
        const bulge = 1.7 + span * 0.16;
        const ctrl = mid.clone();
        ctrl.x += side * (1.1 + bulge * 0.42);
        ctrl.y += bulge;
        ctrl.z += side * 0.45;
        const curve = new THREE.QuadraticBezierCurve3(start, ctrl, end);

        const glowMat = new THREE.MeshBasicMaterial({
          color: 0x3ee6a4, transparent: true, opacity: 0.1,
          blending: THREE.AdditiveBlending, depthWrite: false,
        });
        const glow = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.17, 6, false), glowMat);
        glow.renderOrder = 1;
        groupSkips.add(glow);

        const coreMat = new THREE.MeshBasicMaterial({
          color: 0x3ee6a4, transparent: true, opacity: 0.68,
          blending: THREE.AdditiveBlending, depthWrite: false,
        });
        const core = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.055, 6, false), coreMat);
        core.renderOrder = 2;
        groupSkips.add(core);

        const particle = new THREE.Mesh(
          new THREE.SphereGeometry(0.2, 10, 10),
          new THREE.MeshBasicMaterial({
            color: 0xd9fff0, transparent: true, opacity: 0.94,
            blending: THREE.AdditiveBlending, depthWrite: false,
          }),
        );
        particle.renderOrder = 4;
        curve.getPointAt(0, particle.position);
        groupSkips.add(particle);
        view.skipFlows.push({
          curve, particle,
          offset: edgeIndex * 0.23,
          speed: 0.14 + (edgeIndex % 3) * 0.025,
        });
        edgeIndex += 1;
      }
      view.skipGroup = groupSkips;
      view.group.add(groupSkips);
    };
    /* 自动取景：把堆叠的 8 个包围盒角点投影到相机平面，反解刚好装下的距离。 */
    view.frame = (presetOrDir) => {
      if (!view.meshes.length) return;
      const box = new THREE.Box3();
      for (const m of view.meshes) {
        const half = (m.item.size || 4) / 2;
        const p = m.mesh.position;
        box.expandByPoint(new THREE.Vector3(p.x - half, p.y - half, p.z));
        box.expandByPoint(new THREE.Vector3(p.x + half, p.y + half, p.z));
      }
      if (box.isEmpty()) return;
      const center = box.getCenter(new THREE.Vector3());
      const dir = presetOrDir instanceof THREE.Vector3
        ? presetOrDir.clone().normalize()
        : cameraDirection(presetOrDir || 'iso');
      view.cameraDir.copy(dir);
      const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize();
      const up = new THREE.Vector3().crossVectors(dir, right).normalize();
      const fwd = dir.clone().negate();
      const tanV = Math.tan((camera.fov * Math.PI) / 360);
      const tanH = Math.max(1e-3, tanV * Math.max(0.2, camera.aspect));
      const u = new THREE.Vector3();
      let dist = 1;
      for (let i = 0; i < 8; i++) {
        u.set(
          i & 1 ? box.max.x : box.min.x,
          i & 2 ? box.max.y : box.min.y,
          i & 4 ? box.max.z : box.min.z,
        ).sub(center);
        const fu = u.dot(fwd);
        dist = Math.max(dist, Math.abs(u.dot(right)) / tanH - fu, Math.abs(u.dot(up)) / tanV - fu);
      }
      dist *= 1.06;
      camera.position.copy(center).addScaledVector(dir, dist);
      camera.near = Math.max(0.1, dist * 0.02);
      camera.far = dist * 8;
      camera.updateProjectionMatrix();
      controls.target.copy(center);
      controls.update();
      scene.fog.near = dist * 0.85;
      scene.fog.far = dist * 2.8;
    };

    return () => {
      view.disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointerup', onUp);
      renderer.domElement.removeEventListener('pointermove', onMove);
      renderer.domElement.removeEventListener('pointerleave', onLeave);
      disposeObj(group);
      scene.remove(group);
      scene.remove(floor);
      floor.geometry.dispose();
      if (Array.isArray(floor.material)) floor.material.forEach((mat) => mat.dispose());
      else floor.material.dispose();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
      if (labelRenderer.domElement.parentNode) labelRenderer.domElement.parentNode.removeChild(labelRenderer.domElement);
      viewRef.current = null;
    };
  }, []);

  /* ---------- 数据变化：重建所有切片 / 地形 ---------- */
  useEffect(() => {
    const view = viewRef.current;
    if (!view || view.disposed) return;
    for (const m of view.meshes) { disposeObj(m.mesh); view.group.remove(m.mesh); }
    view.meshes = [];

    const list = items || [];
    if (!list.length) {
      view.rebuildSkips();
      view.refreshLabels();
      return;
    }
    const { explode: ex, heightScale: hs } = optsRef.current;
    const isPyramid = mode === 'pyramid';
    const n = list.length;
    const mid = (n - 1) / 2;

    for (let i = 0; i < n; i++) {
      const it = list[i];
      const size = isPyramid ? it.size : it.size;
      const tex = new THREE.CanvasTexture(it.canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = false;

      let geom;
      const hasHeight = !!(it.plane && hs > 0);
      if (hasHeight) {
        const segX = Math.min(72, Math.max(1, it.W - 1));
        const segY = Math.min(72, Math.max(1, it.H - 1));
        geom = new THREE.PlaneGeometry(size, size, segX, segY);
        const pos = geom.attributes.position;
        const amp = size * 0.22 * hs;
        const plane = it.plane;
        for (let v = 0; v < pos.count; v++) {
          const col = v % (segX + 1);
          const row = Math.floor(v / (segX + 1));
          // PlaneGeometry 的顶点是从左下角开始按行排列的
          const px = Math.min(it.W - 1, Math.round((col / segX) * (it.W - 1)));
          const py = Math.min(it.H - 1, Math.round(((segY - row) / segY) * (it.H - 1)));
          pos.setZ(v, plane[py * it.W + px] * amp);
        }
        pos.needsUpdate = true;
        geom.computeVertexNormals();
      } else {
        geom = new THREE.PlaneGeometry(size, size, 1, 1);
      }

      const mat = new THREE.MeshLambertMaterial({
        map: tex, side: THREE.DoubleSide, emissive: 0x000000,
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.userData.key = it.key;
      mesh.userData.baseZ = 0;
      const dz = isPyramid ? 2.1 * ex : 1.05 * ex;
      const dy = isPyramid ? 1.15 * ex : 0.5 * ex;
      mesh.position.set(0, (i - mid) * dy, -(i - mid) * dz);
      view.group.add(mesh);
      let border = null;
      let borderHalo = null;
      if (isPyramid) {
        const edgeGeom = new THREE.EdgesGeometry(geom, 1);
        border = new THREE.LineSegments(edgeGeom, new THREE.LineBasicMaterial({
          color: 0x78c8ff, transparent: true, opacity: 0.96,
          depthTest: false, blending: THREE.AdditiveBlending,
        }));
        borderHalo = new THREE.LineSegments(edgeGeom, new THREE.LineBasicMaterial({
          color: 0x2f8cff, transparent: true, opacity: 0.34,
          depthTest: false, blending: THREE.AdditiveBlending,
        }));
        borderHalo.scale.setScalar(1.025);
        border.visible = false;
        borderHalo.visible = false;
        border.renderOrder = 5;
        borderHalo.renderOrder = 4;
        mesh.add(border);
        mesh.add(borderHalo);
      }
      view.meshes.push({ mesh, key: it.key, item: it, border, borderHalo });

      if (optsRef.current.showLabels) {
        const el = document.createElement('div');
        const side = i % 2 === 0 ? 1 : -1;
        el.className = 'v3d-label ' + (side > 0 ? 'v3d-label-r' : 'v3d-label-l');
        el.innerHTML = '<b>' + it.label + '</b>' + (it.sub ? '<i>' + it.sub + '</i>' : '');
        const lbl = new CSS2DObject(el);
        lbl.position.set(side * (size / 2 + 0.9), size / 2 + 0.4, 0);
        mesh.add(lbl);
        mesh.userData.label = lbl;
      }
    }
    view.rebuildSkips();
    view.updateFloor();
    view.refreshSelection();
    view.refreshLabels();
    view.frame(view.cameraDir);
  }, [items, mode]);
  /* ---------- 交互与外观的增量更新 ---------- */
  useEffect(() => {
    const view = viewRef.current;
    if (view) view.onSelect = onSelect;
  });

  useEffect(() => {
    const view = viewRef.current;
    if (view) view.autoRotate = !!autoRotate;
  }, [autoRotate]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.refreshSelection();
    view.refreshLabels();
  }, [selectedKey]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || view.disposed) return;
    view.hoveredKey = hoveredKey;
    view.refreshSelection();
    view.refreshLabels();
  }, [hoveredKey]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || view.disposed) return;
    view.refreshLabels();
  }, [allLabels, showLabels, mode, milestoneSet]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || view.disposed) return;
    view.rebuildSkips();
  }, [skipEdges, mode]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || view.disposed) return;
    const n = view.meshes.length;
    if (!n) return;
    const mid = (n - 1) / 2;
    const isPyramid = mode === 'pyramid';
    const dz = isPyramid ? 2.1 * explode : 1.05 * explode;
    const dy = isPyramid ? 1.15 * explode : 0.5 * explode;
    view.meshes.forEach((m, i) => {
      m.mesh.position.set(0, (i - mid) * dy, -(i - mid) * dz);
    });
    view.rebuildSkips();
    view.updateFloor();
    view.refreshSelection();
  }, [explode, mode]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || view.disposed) return;
    view.frame('iso');
    setCameraPreset('iso');
  }, [resetSignal]);

  const chooseCamera = (preset) => {
    const view = viewRef.current;
    if (!view || view.disposed) return;
    setCameraPreset(preset);
    view.frame(preset);
  };

  const hasData = !!(items && items.length);
  return (
    <div
      className="v3d"
      ref={hostRef}
      data-v3d-visible-labels={visibleLabelCount}
      data-v3d-skip-count={skipCount}
      data-v3d-hovered={hoveredKey || ''}
    >
      <div className="v3d-toolbar" role="group" aria-label="3D 视角与标签">
        {[
          ['iso', '等轴测'],
          ['side', '侧视'],
          ['front', '正视'],
        ].map(([id, label]) => (
          <button
            type="button"
            key={id}
            className={'v3d-toolbtn' + (cameraPreset === id ? ' is-on' : '')}
            data-v3d-camera={id}
            aria-pressed={cameraPreset === id}
            onClick={() => chooseCamera(id)}
          >{label}</button>
        ))}
        {mode === 'pyramid' ? (
          <>
            <span className="v3d-toolbar-sep" aria-hidden="true" />
            <button
              type="button"
              className={'v3d-toolbtn' + (allLabels ? ' is-label-on' : '')}
              data-v3d-all-labels
              aria-pressed={allLabels}
              onClick={() => setAllLabels((value) => !value)}
            >全部标签</button>
          </>
        ) : null}
      </div>
      <div className="v3d-hint">
        拖拽旋转 · 滚轮缩放 · 右键平移 · 点击切片选中 · {mode === 'pyramid'
          ? skipCount + ' 条颈部跨层跳连'
          : '当前模式不绘制跨层跳连'}
      </div>
      {!hasData ? <div className="v3d-empty">等待推理结果…</div> : null}
    </div>
  );
}
