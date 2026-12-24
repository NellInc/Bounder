// Wave 1B single-atlas UV loader for Bounder's 14 civic buildings and Guardian drone.
// Enabled by default on desktop hardware-WebGL (`shouldLoadNb3Atlas` gates off software
// rasterisers and constrained touch devices; `?atlas=0` or `?nb3=0` disables it).
// Presentation only: geometry vertices, BUILDING_SPECS.visibleBounds, segmentIntersectsExpandedBuilding
// clearances, and recorded decision receipts remain 100% unchanged.

export const NB3_ATLAS_SCHEMA = "bounder-nb3-town-atlas/v1";
export const NB3_ATLAS_DIMENSION = 2048;
export const MAX_NB3_ATLAS_WEBP_BYTES = 1_000_000;
export const MAX_NB3_MANIFEST_BYTES = 262_144;
export const DEFAULT_NB3_MANIFEST_URL = "./assets/nb3-town-atlas.json";
export const NB3_FETCH_TIMEOUT_MS = 8_000;

export const shouldLoadNb3Atlas = ({ startingQualityReason = "" } = {}) => (
  typeof startingQualityReason === "string" && startingQualityReason === ""
);

export const isNb3AtlasRequested = ({
  document: doc = globalThis.document,
  location: loc = globalThis.location,
  stage = null,
  globalObject = globalThis,
  defaultEnabled = true
} = {}) => {
  try {
    const search = typeof loc?.search === "string" ? loc.search : "";
    if (search) {
      const params = new URLSearchParams(search);
      const flag = params.get("atlas") ?? params.get("nb3");
      if (flag === "0" || flag === "false") return false;
      if (flag === "1" || flag === "true") return true;
    }
    if (stage?.dataset?.nb3Atlas === "0") return false;
    if (stage?.dataset?.nb3Atlas === "1") return true;
    if (doc?.documentElement?.dataset?.nb3Atlas === "0") return false;
    if (doc?.documentElement?.dataset?.nb3Atlas === "1") return true;
    const meta = doc?.querySelector?.('meta[name="bounder-nb3-atlas"]');
    const metaContent = meta?.getAttribute?.("content");
    if (metaContent === "0") return false;
    if (metaContent === "1") return true;
    if (typeof globalObject?.__BOUNDER_NB3_ATLAS__ === "boolean") {
      return globalObject.__BOUNDER_NB3_ATLAS__;
    }
    return Boolean(defaultEnabled);
  } catch {
    return false;
  }
};

const isSafeRelativeAssetName = (value) => (
  typeof value === "string"
  && value.length > 0
  && value.length <= 255
  && !value.includes("\\")
  && !value.includes("..")
  && !value.startsWith("/")
  && !/^[a-z][a-z0-9+.-]*:/i.test(value)
  && !/[\u0000-\u001f\u007f]/u.test(value)
);

const isValidUvEntry = (entry) => {
  const uv = entry?.uv;
  if (!uv || typeof uv !== "object") return false;
  const { u0, v0, u1, v1, offset, repeat } = uv;
  if (![u0, v0, u1, v1].every((n) => typeof n === "number" && Number.isFinite(n))) return false;
  if (!(u0 >= 0 && u0 < u1 && u1 <= 1 && v0 >= 0 && v0 < v1 && v1 <= 1)) return false;
  if (!Array.isArray(offset) || offset.length !== 2 || !offset.every(Number.isFinite)) return false;
  if (!Array.isArray(repeat) || repeat.length !== 2 || !repeat.every((n) => Number.isFinite(n) && n > 0 && n <= 1)) {
    return false;
  }
  return true;
};

export const validateNb3Manifest = (manifest) => {
  if (!manifest || typeof manifest !== "object") {
    throw new Error("NB3 atlas manifest must be an object");
  }
  if (manifest.schema !== NB3_ATLAS_SCHEMA) {
    throw new Error(`Unsupported NB3 atlas schema: ${String(manifest.schema)}`);
  }
  if (manifest.width !== NB3_ATLAS_DIMENSION || manifest.height !== NB3_ATLAS_DIMENSION) {
    throw new Error(`NB3 atlas must be ${NB3_ATLAS_DIMENSION}x${NB3_ATLAS_DIMENSION}`);
  }
  if (
    typeof manifest.webp_bytes !== "number"
    || !Number.isFinite(manifest.webp_bytes)
    || manifest.webp_bytes <= 0
    || manifest.webp_bytes >= MAX_NB3_ATLAS_WEBP_BYTES
  ) {
    throw new Error(`NB3 atlas WebP exceeds 1.0 MB budget (${String(manifest.webp_bytes)} bytes)`);
  }
  if (!isSafeRelativeAssetName(manifest.atlas_webp)) {
    throw new Error("NB3 atlas_webp must be a safe same-origin relative filename");
  }
  if (!manifest.buildings || typeof manifest.buildings !== "object") {
    throw new Error("NB3 atlas manifest missing buildings map");
  }
  for (const [name, building] of Object.entries(manifest.buildings)) {
    if (!isValidUvEntry(building?.facade) || !isValidUvEntry(building?.roofRegion)) {
      throw new Error(`NB3 atlas building ${name} has invalid UV region bounds`);
    }
  }
  if (manifest.drone) {
    if (!isValidUvEntry(manifest.drone.body) || !isValidUvEntry(manifest.drone.deck)) {
      throw new Error("NB3 atlas drone entry has invalid UV region bounds");
    }
  }
  return manifest;
};

export const resolveSiblingAssetUrl = (manifestUrl, assetFilename) => {
  if (!isSafeRelativeAssetName(assetFilename)) {
    throw new Error("Unsafe NB3 atlas asset filename");
  }
  const slashIndex = manifestUrl.lastIndexOf("/");
  const directory = slashIndex >= 0 ? manifestUrl.slice(0, slashIndex + 1) : "./";
  return `${directory}${assetFilename}`;
};

// Faceted gable roofs in scene.js omit a UV attribute; synthesize planar [0..1] UVs from
// existing vertex positions without mutating position coordinates or bounding volumes.
export const ensurePlanarRoofUvs = (THREE, geometry) => {
  if (!geometry || typeof geometry.getAttribute !== "function") return false;
  if (geometry.getAttribute("uv")) return false;
  const positions = geometry.getAttribute("position");
  if (!positions || positions.count <= 0) return false;

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.count; i += 1) {
    const x = positions.getX(i);
    const z = positions.getZ(i);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const spanX = Math.max(1e-6, maxX - minX);
  const spanZ = Math.max(1e-6, maxZ - minZ);
  const uvs = new Float32Array(positions.count * 2);
  for (let i = 0; i < positions.count; i += 1) {
    uvs[i * 2] = (positions.getX(i) - minX) / spanX;
    uvs[i * 2 + 1] = (positions.getZ(i) - minZ) / spanZ;
  }
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  return true;
};

// Painted facades carry their windows in the texture, so an evening grade cannot light them as
// geometry. Glass is the darkest paint on a facade: the shader adds the shared glow there only.
const lightPaintedWindows = (material, glow) => {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.paintedWindowGlow = glow;
    shader.fragmentShader = `uniform vec3 paintedWindowGlow;\n${shader.fragmentShader}`.replace(
      "#include <emissivemap_fragment>",
      `#include <emissivemap_fragment>
      totalEmissiveRadiance += paintedWindowGlow * (1.0 - smoothstep(0.04, 0.11, dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722))));`
    );
  };
};

const createRegionMaterialClone = ({
  THREE,
  sourceMaterial,
  atlasTexture,
  regionEntry,
  tintHex = "#ffffff"
}) => {
  const regionTexture = atlasTexture.clone();
  const { offset, repeat } = regionEntry.uv;
  regionTexture.wrapS = THREE.ClampToEdgeWrapping;
  regionTexture.wrapT = THREE.ClampToEdgeWrapping;
  regionTexture.colorSpace = THREE.SRGBColorSpace;
  regionTexture.offset.set(offset[0], offset[1]);
  regionTexture.repeat.set(repeat[0], repeat[1]);
  regionTexture.needsUpdate = true;

  const cloned = sourceMaterial.clone();
  cloned.color.set(tintHex);
  cloned.map = regionTexture;
  cloned.userData = {
    ...cloned.userData,
    nb3RegionId: regionEntry.regionId,
    nb3UvRect: { ...regionEntry.uv }
  };
  cloned.needsUpdate = true;
  return { material: cloned, texture: regionTexture };
};

const classifyBuildingPart = (mesh, footprint) => {
  const explicit = mesh?.userData?.nb3Part;
  if (explicit === "facade" || explicit === "roof") return explicit;
  if (!mesh?.isMesh || !footprint) return null;
  const y = mesh.position?.y ?? 0;
  if (Math.abs(y - (footprint.height / 2 + 0.12)) < 0.05) return "facade";
  if (Math.abs(y - (footprint.height + 0.12)) < 0.05) return "roof";
  return null;
};

const classifyDronePart = (mesh) => {
  const explicit = mesh?.userData?.nb3Part;
  if (explicit === "drone_body" || explicit === "drone_deck") return explicit;
  if (!mesh?.isMesh || mesh.userData?.beacon || mesh.userData?.envelope || mesh.userData?.envelopeReticle) {
    return null;
  }
  const params = mesh.geometry?.parameters;
  if (!params) return null;
  if (Math.abs((params.width ?? 0) - 0.82) < 0.02 && Math.abs((params.height ?? 0) - 0.22) < 0.02) {
    return "drone_body";
  }
  if (Math.abs((params.width ?? 0) - 0.68) < 0.02 && Math.abs((params.height ?? 0) - 0.04) < 0.02) {
    return "drone_deck";
  }
  return null;
};

export const applyNb3AtlasToScene = ({
  THREE,
  scene,
  townBuildings = null,
  drone = null,
  fleetDrones = null,
  paintedWindowGlow = null,
  manifest,
  atlasTexture
}) => {
  validateNb3Manifest(manifest);
  atlasTexture.colorSpace = THREE.SRGBColorSpace;
  atlasTexture.flipY = manifest.flipY !== false;
  atlasTexture.wrapS = THREE.ClampToEdgeWrapping;
  atlasTexture.wrapT = THREE.ClampToEdgeWrapping;
  atlasTexture.anisotropy = 8;

  const buildingGroups = Array.isArray(townBuildings) && townBuildings.length > 0
    ? townBuildings
    : (scene?.children ?? []).filter((child) => child?.userData?.footprint && child?.userData?.name);

  const createdMaterials = [];
  const createdTextures = [atlasTexture];
  const mutatedMeshes = [];
  const hiddenMeshes = [];
  let appliedBuildings = 0;

  // Hide procedural 3D window boxes so NB3 painted architectural facades never double-window.
  scene?.traverse?.((obj) => {
    if (obj?.userData?.nb3HideWhenAtlas && obj.visible !== false) {
      obj.visible = false;
      hiddenMeshes.push(obj);
    }
  });

  for (const group of buildingGroups) {
    const buildingName = group?.userData?.name;
    const footprint = group?.userData?.footprint;
    const record = buildingName ? manifest.buildings[buildingName] : null;
    if (!record) continue;

    let matchedBuilding = false;
    for (const child of group.children ?? []) {
      if (!child?.isMesh || !child.material?.isMeshStandardMaterial) continue;
      const part = classifyBuildingPart(child, footprint);
      if (!part) continue;

      if (part === "roof") {
        ensurePlanarRoofUvs(THREE, child.geometry);
      }
      const regionEntry = part === "facade" ? record.facade : record.roofRegion;
      const fallbackMaterial = child.userData.nb3FallbackMaterial ?? child.material;
      const { material, texture } = createRegionMaterialClone({
        THREE,
        sourceMaterial: fallbackMaterial,
        atlasTexture,
        regionEntry,
        tintHex: "#ffffff"
      });
      if (part === "facade" && paintedWindowGlow) lightPaintedWindows(material, paintedWindowGlow);
      child.userData.nb3FallbackMaterial = fallbackMaterial;
      child.material = material;
      createdMaterials.push(material);
      createdTextures.push(texture);
      mutatedMeshes.push(child);
      matchedBuilding = true;
    }
    if (matchedBuilding) appliedBuildings += 1;
  }

  if (manifest.drone) {
    const droneTargets = [
      ...(drone ? [{ root: drone, bodyTint: "#ffffff" }] : []),
      ...(Array.isArray(fleetDrones)
        ? fleetDrones.map((companion) => ({ root: companion, bodyTint: "#d7dfd9" }))
        : [])
    ];
    for (const { root, bodyTint } of droneTargets) {
      root.traverse?.((partMesh) => {
        if (!partMesh?.isMesh || !partMesh.material?.isMeshStandardMaterial) return;
        const dronePart = classifyDronePart(partMesh);
        if (!dronePart) return;
        const regionEntry = dronePart === "drone_body" ? manifest.drone.body : manifest.drone.deck;
        const fallbackMaterial = partMesh.userData.nb3FallbackMaterial ?? partMesh.material;
        const { material, texture } = createRegionMaterialClone({
          THREE,
          sourceMaterial: fallbackMaterial,
          atlasTexture,
          regionEntry,
          tintHex: dronePart === "drone_body" ? bodyTint : "#ffffff"
        });
        partMesh.userData.nb3FallbackMaterial = fallbackMaterial;
        partMesh.material = material;
        createdMaterials.push(material);
        createdTextures.push(texture);
        mutatedMeshes.push(partMesh);
      });
    }
  }

  const restore = () => {
    for (const mesh of mutatedMeshes) {
      if (mesh.userData?.nb3FallbackMaterial) {
        mesh.material = mesh.userData.nb3FallbackMaterial;
      }
    }
    for (const mesh of hiddenMeshes) {
      mesh.visible = true;
    }
    for (const material of createdMaterials) material.dispose?.();
    for (const texture of createdTextures) texture.dispose?.();
  };

  return {
    appliedBuildings,
    appliedMeshes: mutatedMeshes.length,
    restore
  };
};

const loadTextureSameOrigin = (THREE, url, customLoader = null) => new Promise((resolve, reject) => {
  const loader = customLoader ?? new THREE.TextureLoader();
  loader.load(
    url,
    (texture) => resolve(texture),
    undefined,
    (error) => reject(error instanceof Error ? error : new Error("NB3 atlas WebP failed to decode"))
  );
});

export const loadNb3TownAtlas = async ({
  THREE: suppliedTHREE = null,
  scene,
  townBuildings = null,
  drone = null,
  fleetDrones = null,
  paintedWindowGlow = null,
  startingQualityReason = "",
  manifestUrl = DEFAULT_NB3_MANIFEST_URL,
  atlasUrl = null,
  fetchImpl = globalThis.fetch,
  textureLoader = null,
  timeoutMs = NB3_FETCH_TIMEOUT_MS,
  onApplied = null
} = {}) => {
  // Hard quality gate: never fetch on SwiftShader, llvmpipe, or constrained touch devices.
  if (!shouldLoadNb3Atlas({ startingQualityReason })) {
    return {
      loaded: false,
      skipped: true,
      reason: startingQualityReason || "quality-gated",
      appliedBuildings: 0,
      appliedMeshes: 0
    };
  }
  if (typeof fetchImpl !== "function" || !scene) {
    return {
      loaded: false,
      skipped: true,
      reason: "environment-unavailable",
      appliedBuildings: 0,
      appliedMeshes: 0
    };
  }

  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller
    ? globalThis.setTimeout?.(() => controller.abort(), timeoutMs)
    : null;

  try {
    const response = await fetchImpl(manifestUrl, {
      credentials: "same-origin",
      signal: controller?.signal
    });
    if (!response?.ok) {
      return {
        loaded: false,
        skipped: false,
        reason: "manifest-unavailable",
        appliedBuildings: 0,
        appliedMeshes: 0
      };
    }

    const rawText = await response.text();
    if (rawText.length > MAX_NB3_MANIFEST_BYTES) {
      throw new Error("NB3 atlas manifest exceeds byte budget");
    }
    const manifest = validateNb3Manifest(JSON.parse(rawText));
    const resolvedAtlasUrl = atlasUrl ?? resolveSiblingAssetUrl(manifestUrl, manifest.atlas_webp);

    const THREE = suppliedTHREE ?? await import("three");
    const atlasTexture = await loadTextureSameOrigin(THREE, resolvedAtlasUrl, textureLoader);
    const applied = applyNb3AtlasToScene({
      THREE,
      scene,
      townBuildings,
      drone,
      fleetDrones,
      paintedWindowGlow,
      manifest,
      atlasTexture
    });

    const summary = {
      loaded: true,
      skipped: false,
      reason: "",
      webpBytes: manifest.webp_bytes,
      appliedBuildings: applied.appliedBuildings,
      appliedMeshes: applied.appliedMeshes,
      restore: applied.restore
    };
    onApplied?.(summary);
    return summary;
  } catch {
    // Graceful fallback: keep existing solid-hex and procedural maquette materials untouched.
    return {
      loaded: false,
      skipped: false,
      reason: "atlas-fallback",
      appliedBuildings: 0,
      appliedMeshes: 0
    };
  } finally {
    if (timer !== null && timer !== undefined) globalThis.clearTimeout?.(timer);
  }
};
