// filename: js/glb.js
// Small self-contained glTF 2.0 binary (.glb) reader for the Asset Foundry.
// It reads uncompressed core meshes, PBR material factors and embedded PNG
// textures. Compressed extensions are rejected explicitly so callers can fall
// back to procedural originals instead of shipping a decoder dependency.

const MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"
const COMPONENTS = {
  5120: { Ctor: Int8Array, size: 1 },
  5121: { Ctor: Uint8Array, size: 1 },
  5122: { Ctor: Int16Array, size: 2 },
  5123: { Ctor: Uint16Array, size: 2 },
  5125: { Ctor: Uint32Array, size: 4 },
  5126: { Ctor: Float32Array, size: 4 },
};
const ITEM_SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
export const SUPPORTED_EXTENSIONS = Object.freeze([]);

export class GLBError extends Error {
  constructor(message, code = "bad_glb") {
    super(message);
    this.name = "GLBError";
    this.code = code;
  }
}

const toBytes = (input) => {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  throw new GLBError("GLB input must be an ArrayBuffer or typed array", "bad_input");
};

export function parseGLB(input) {
  const bytes = toBytes(input);
  if (bytes.byteLength < 12) throw new GLBError("GLB is shorter than its header", "truncated");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== MAGIC) throw new GLBError("Not a GLB file", "bad_magic");
  const version = view.getUint32(4, true);
  if (version !== 2) throw new GLBError(`Unsupported GLB version ${version}`, "bad_version");
  const declared = view.getUint32(8, true);
  if (declared > bytes.byteLength) throw new GLBError("GLB is truncated", "truncated");
  if (declared < 20) throw new GLBError("GLB has no JSON chunk", "missing_json");

  let jsonBytes = null;
  let bin = null;
  let offset = 12;
  while (offset + 8 <= declared) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    offset += 8;
    if (offset + length > declared) throw new GLBError("GLB chunk extends past the file", "truncated");
    const chunk = bytes.subarray(offset, offset + length);
    offset += length;
    if (type === CHUNK_JSON && !jsonBytes) jsonBytes = chunk;
    else if (type === CHUNK_BIN && !bin) bin = chunk;
  }
  if (!jsonBytes) throw new GLBError("GLB has no JSON chunk", "missing_json");
  let json;
  try {
    json = JSON.parse(new TextDecoder().decode(jsonBytes));
  } catch (error) {
    throw new GLBError(`GLB JSON is invalid: ${error.message}`, "bad_json");
  }
  if (json?.asset?.version !== "2.0") throw new GLBError("Only glTF 2.0 assets are supported", "bad_version");
  const support = new Set(SUPPORTED_EXTENSIONS);
  for (const ext of json.extensionsRequired ?? []) {
    if (!support.has(ext)) throw new GLBError(`Unsupported required extension: ${ext}`, `unsupported_extension:${ext}`);
  }
  if (Array.isArray(json.buffers) && json.buffers.length) {
    if (json.buffers.length > 1) throw new GLBError("Multiple GLB buffers are not supported", "bad_buffer");
    if (json.buffers[0].uri) throw new GLBError("GLB must be self-contained", "external_buffer");
    if (!bin) throw new GLBError("GLB is missing its BIN chunk", "missing_bin");
    if ((json.buffers[0].byteLength ?? 0) > bin.byteLength) throw new GLBError("GLB BIN chunk is truncated", "truncated");
  }
  return { json, bin };
}

function bufferViewBytes(glb, index) {
  const viewDef = glb.json.bufferViews?.[index];
  if (!viewDef) throw new GLBError(`Missing bufferView ${index}`, "bad_buffer_view");
  if (viewDef.buffer !== 0) throw new GLBError("Only one GLB buffer is supported", "bad_buffer_view");
  const start = viewDef.byteOffset ?? 0;
  const end = start + viewDef.byteLength;
  if (start < 0 || end > glb.bin.byteLength) throw new GLBError("bufferView is outside the BIN chunk", "bad_buffer_view");
  return glb.bin.subarray(start, end);
}

/** Raw bytes for an embedded image, or null if it is external. */
export function readImageBytes(glb, imageIndex) {
  const image = glb.json.images?.[imageIndex];
  if (!image) return null;
  if (image.uri) throw new GLBError("External image URIs are not supported", "external_image");
  if (image.bufferView === undefined) throw new GLBError("Image has no bufferView", "bad_image");
  return { bytes: bufferViewBytes(glb, image.bufferView), mimeType: image.mimeType ?? "image/png", name: image.name ?? "" };
}

export function readAccessor(glb, index) {
  const accessor = glb.json.accessors?.[index];
  if (!accessor) throw new GLBError(`Missing accessor ${index}`, "bad_accessor");
  if (accessor.sparse) throw new GLBError("Sparse accessors are not supported", "unsupported_sparse");
  const compDef = COMPONENTS[accessor.componentType];
  const itemSize = ITEM_SIZES[accessor.type];
  if (!compDef || !itemSize) throw new GLBError("Unsupported accessor type", "bad_accessor");
  const count = accessor.count ?? 0;
  if (!Number.isInteger(count) || count < 0) throw new GLBError("Bad accessor count", "bad_accessor");
  const normalized = accessor.normalized === true;
  const out = normalized ? new Float32Array(count * itemSize) : new compDef.Ctor(count * itemSize);
  if (accessor.bufferView === undefined) return { array: out, itemSize, count, componentType: accessor.componentType, normalized };
  const bytes = bufferViewBytes(glb, accessor.bufferView);
  const viewDef = glb.json.bufferViews[accessor.bufferView];
  const stride = viewDef.byteStride || itemSize * compDef.size;
  const base = accessor.byteOffset ?? 0;
  if (base < 0 || count > 0 && base + (count - 1) * stride + itemSize * compDef.size > bytes.byteLength) {
    throw new GLBError("Accessor reads past its bufferView", "bad_accessor");
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const read = (offset, componentType) => {
    switch (componentType) {
      case 5120: return dv.getInt8(offset);
      case 5121: return dv.getUint8(offset);
      case 5122: return dv.getInt16(offset, true);
      case 5123: return dv.getUint16(offset, true);
      case 5125: return dv.getUint32(offset, true);
      default: return dv.getFloat32(offset, true);
    }
  };
  const scale = (value) => {
    if (!normalized) return value;
    if (accessor.componentType === 5120) return Math.max(value / 127, -1);
    if (accessor.componentType === 5121) return value / 255;
    if (accessor.componentType === 5122) return Math.max(value / 32767, -1);
    if (accessor.componentType === 5123) return value / 65535;
    return value;
  };
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < itemSize; k++) {
      const at = base + i * stride + k * compDef.size;
      out[i * itemSize + k] = scale(read(at, accessor.componentType));
    }
  }
  return { array: out, itemSize, count, componentType: accessor.componentType, normalized };
}

export function readPrimitive(glb, primitive) {
  if (!primitive || typeof primitive !== "object") throw new GLBError("Missing mesh primitive", "bad_primitive");
  if (primitive.mode !== undefined && primitive.mode !== 4) throw new GLBError("Only triangle primitives are supported", "bad_primitive");
  if (primitive.targets?.length) throw new GLBError("Morph targets are not supported", "unsupported_morph");
  const attrs = primitive.attributes ?? {};
  if (attrs.POSITION === undefined) throw new GLBError("Primitive has no POSITION", "bad_primitive");
  const positions = readAccessor(glb, attrs.POSITION);
  if (positions.itemSize !== 3) throw new GLBError("POSITION must be VEC3", "bad_primitive");
  const vertices = positions.count;
  const normals = attrs.NORMAL !== undefined ? readAccessor(glb, attrs.NORMAL) : null;
  if (normals && (normals.itemSize !== 3 || normals.count !== vertices)) throw new GLBError("Bad NORMAL accessor", "bad_primitive");
  const uvs = attrs.TEXCOORD_0 !== undefined ? readAccessor(glb, attrs.TEXCOORD_0) : null;
  if (uvs && (uvs.itemSize !== 2 || uvs.count !== vertices)) throw new GLBError("Bad TEXCOORD_0 accessor", "bad_primitive");
  const colors = attrs.COLOR_0 !== undefined ? readAccessor(glb, attrs.COLOR_0) : null;
  if (colors && colors.count !== vertices) throw new GLBError("Bad COLOR_0 accessor", "bad_primitive");
  let indices;
  if (primitive.indices !== undefined) {
    const acc = readAccessor(glb, primitive.indices);
    if (acc.itemSize !== 1) throw new GLBError("Indices must be SCALAR", "bad_primitive");
    indices = acc.array;
  } else {
    indices = vertices > 65535 ? new Uint32Array(vertices) : new Uint16Array(vertices);
    for (let i = 0; i < vertices; i++) indices[i] = i;
  }
  return {
    positions: positions.array,
    normals: normals?.array ?? null,
    uvs: uvs?.array ?? null,
    colors: colors?.array ?? null,
    colorSize: colors?.itemSize ?? 0,
    indices,
    material: Number.isInteger(primitive.material) ? primitive.material : -1,
    triangles: Math.floor(indices.length / 3),
    vertices,
  };
}

/** Parse one GLB into a flat set of renderable primitives and material/texture descriptions. */
export function readGLB(input) {
  const glb = parseGLB(input);
  const { json } = glb;
  const entries = [];
  const visit = (nodeIndex, parentMatrix, inheritedName = "") => {
    const node = json.nodes?.[nodeIndex];
    if (!node) return;
    const local = nodeMatrix(node);
    const matrix = parentMatrix ? multiplyMatrix(parentMatrix, local) : local;
    const name = node.name ? `${inheritedName}${inheritedName ? "/" : ""}${node.name}` : inheritedName;
    if (node.mesh !== undefined) {
      const mesh = json.meshes?.[node.mesh];
      if (!mesh) throw new GLBError(`Missing mesh ${node.mesh}`, "bad_mesh");
      for (const [primIndex, primitive] of (mesh.primitives ?? []).entries()) {
        const data = readPrimitive(glb, primitive);
        applyMatrix(data, matrix);
        entries.push({ ...data, name: `${name || mesh.name || "mesh"}:${primIndex}` });
      }
    }
    for (const child of node.children ?? []) visit(child, matrix, name);
  };
  const sceneIndex = Number.isInteger(json.scene) ? json.scene : 0;
  const sceneNodes = json.scenes?.[sceneIndex]?.nodes;
  if (sceneNodes?.length) {
    for (const nodeIndex of sceneNodes) visit(nodeIndex, null, "");
  } else {
    for (const [nodeIndex, node] of (json.nodes ?? []).entries()) {
      if (!node.parent) visit(nodeIndex, null, "");
    }
  }
  if (!entries.length) throw new GLBError("GLB has no triangle geometry", "empty_glb");
  const images = (json.images ?? []).map((_image, i) => readImageBytes(glb, i));
  const textures = (json.textures ?? []).map((texture) => ({
    source: texture.source ?? -1,
    sampler: texture.sampler ?? -1,
  }));
  const materials = (json.materials ?? []).map((material) => {
    const pbr = material.pbrMetallicRoughness ?? {};
    return {
      name: material.name ?? "material",
      baseColorFactor: pbr.baseColorFactor ?? [1, 1, 1, 1],
      metallicFactor: pbr.metallicFactor ?? 1,
      roughnessFactor: pbr.roughnessFactor ?? 1,
      baseColorTexture: pbr.baseColorTexture?.index ?? -1,
      metallicRoughnessTexture: pbr.metallicRoughnessTexture?.index ?? -1,
      normalTexture: material.normalTexture?.index ?? -1,
      emissiveFactor: material.emissiveFactor ?? [0, 0, 0],
      alphaMode: material.alphaMode ?? "OPAQUE",
      doubleSided: material.doubleSided === true,
    };
  });
  const stats = {
    triangles: entries.reduce((sum, e) => sum + e.triangles, 0),
    vertices: entries.reduce((sum, e) => sum + e.vertices, 0),
    primitives: entries.length,
    materials: materials.length,
    textures: textures.length,
  };
  return { json, glb, entries, images, textures, materials, stats };
}

function nodeMatrix(node) {
  if (Array.isArray(node.matrix) && node.matrix.length === 16) return Float64Array.from(node.matrix);
  const translation = node.translation ?? [0, 0, 0];
  const rotation = node.rotation ?? [0, 0, 0, 1];
  const scale = node.scale ?? [1, 1, 1];
  const [x, y, z, w] = rotation;
  const xx = x * x, yy = y * y, zz = z * z;
  const xy = x * y, xz = x * z, yz = y * z;
  const wx = w * x, wy = w * y, wz = w * z;
  const [sx, sy, sz] = scale;
  return Float64Array.from([
    (1 - 2 * (yy + zz)) * sx, 2 * (xy + wz) * sx, 2 * (xz - wy) * sx, 0,
    2 * (xy - wz) * sy, (1 - 2 * (xx + zz)) * sy, 2 * (yz + wx) * sy, 0,
    2 * (xz + wy) * sz, 2 * (yz - wx) * sz, (1 - 2 * (xx + yy)) * sz, 0,
    translation[0], translation[1], translation[2], 1,
  ]);
}
function multiplyMatrix(a, b) {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + r] * b[c * 4 + k];
      out[c * 4 + r] = sum;
    }
  return out;
}
function applyMatrix(data, m) {
  if (!m) return;
  const isIdentity = m[0] === 1 && m[5] === 1 && m[10] === 1 && m[12] === 0 && m[13] === 0 && m[14] === 0 && m[1] === 0 && m[2] === 0 && m[4] === 0 && m[6] === 0 && m[8] === 0 && m[9] === 0 && m[3] === 0 && m[7] === 0 && m[11] === 0 && m[15] === 1;
  if (isIdentity) return;
  const p = data.positions;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    p[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
    p[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    p[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  }
  if (data.normals) {
    const n = data.normals;
    for (let i = 0; i < n.length; i += 3) {
      const x = n[i], y = n[i + 1], z = n[i + 2];
      const nx = m[0] * x + m[4] * y + m[8] * z;
      const ny = m[1] * x + m[5] * y + m[9] * z;
      const nz = m[2] * x + m[6] * y + m[10] * z;
      const len = Math.hypot(nx, ny, nz) || 1;
      n[i] = nx / len;
      n[i + 1] = ny / len;
      n[i + 2] = nz / len;
    }
  }
}
