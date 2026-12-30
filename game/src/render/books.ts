/*
  The books on the shelves: one box each, all in one draw call.
*/

import * as THREE from "three";
import { Cell, Cells, Filled, SLOTS } from "../cells";
import { art, CASES, CASE_DEPTH, uvOf, Vec2 } from "../layout";
import { Book, ROOM_BOOKS } from "../shelves";
import { inkMaterial } from "./ink";

/** How far in front of the wall a spine stands at most. */
export const SPINE_DEPTH = CASE_DEPTH - 0.035;

const vec3s = (vectors: Vec2[]) =>
  `vec3[4](${vectors
    .map(({ x, z }) => `vec3(${x.toFixed(5)}, 0.0, ${z.toFixed(5)})`)
    .join(", ")})`;

const vertex = String.raw`
  in vec3 aFace;   // which face, and the corner on it
  in vec4 iPlace;  // along the wall, height, roll, depth of the spine
  in vec4 iSize;   // width, height, depth, wall
  in vec4 iRect;   // the spine in the atlas
  in float iTint;
  uniform vec4 uPages;
  uniform vec4 uPicked;  // instance, how far it is pulled out, lift, hidden
  uniform vec2 uSought;  // instance, strength
  out vec2 vUv;
  flat out float vFace;
  flat out float vTint;
  flat out float vGlow;
  flat out float vDim;
  flat out vec2 vMiddle;

  const vec3 CENTRE[4] = ${vec3s(CASES.map((wall) => wall.centre))};
  const vec3 RIGHT[4] = ${vec3s(CASES.map((wall) => wall.right))};
  const vec3 NORMAL[4] = ${vec3s(CASES.map((wall) => wall.normal))};

  void main() {
    float id = float(gl_InstanceID);
    bool picked = abs(id - uPicked.x) < 0.5;
    int wall = int(iSize.w + 0.5);
    vec2 p = vec2(position.x * iSize.x, position.y * iSize.y);
    float s = sin(iPlace.z), c = cos(iPlace.z);
    vec2 q = vec2(p.x * c - p.y * s, p.x * s + p.y * c);
    float depth = iPlace.w + position.z * iSize.z;
    if (picked) depth += uPicked.y;
    float lift = picked ? uPicked.z : 0.0;

    place(CENTRE[wall] + RIGHT[wall] * (iPlace.x + q.x)
          + NORMAL[wall] * depth + vec3(0.0, iPlace.y + q.y + lift, 0.0), iSize.w);
    if (picked && uPicked.w > 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    // a book that was taken away
    if (iTint < 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
#ifdef GHOST
    // from behind, a spine is all there is to a book
    if (aFace.x > 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
#endif

    vFace = aFace.x;
    vTint = iTint;
    vGlow = (picked ? min(uPicked.y * 6.0, 1.0) * 0.35 : 0.0)
          + (abs(id - uSought.x) < 0.5 ? uSought.y : 0.0);
    // on the open shelf the others step back for the book that was sought
    bool other = uSought.x >= 0.0 && abs(id - uSought.x) > 0.5;
    vDim = other ? (picked ? 0.2 : 0.55) : 0.0;
    vec4 rect = aFace.x < 0.5 ? iRect : uPages;
    vUv = mix(rect.xy, rect.zw, aFace.yz);
    vMiddle = (iRect.xy + iRect.zw) * 0.5;
    vShade = aFace.x < 0.5 ? 1.0 : aFace.x < 1.5 ? 0.62 : 0.66;
    // the shelf above keeps the light off the heads
    vShade *= mix(0.72, 1.0, smoothstep(0.42, 0.24, iSize.y * position.y));
    vStroke = vec2(iPlace.x + p.x + iTint * 7.0, iPlace.y + p.y);
  }
`;

const fragment = String.raw`
  uniform sampler2D tSpines;
  in vec2 vUv;
  flat in float vFace;
  flat in float vTint;
  flat in float vGlow;
  flat in float vDim;
  flat in vec2 vMiddle;

  void main() {
    float ragged = trimEdges();
    vec3 albedo = vFace < 1.5
      ? texture(tSpines, vUv).rgb
      : textureLod(tSpines, vMiddle, 5.6).rgb * 0.92;
    albedo *= 0.80 + 0.30 * vTint;
    vec3 color = ink(albedo, 1.0, 0.0, ragged);
    color += albedo * vec3(0.75, 0.85, 0.55) * vGlow;
    outColor = finish(color * (1.0 - vDim * uOpen), 1.0);
  }
`;

/** Five faces of a box from (-0.5, 0, -1) to (0.5, 1, 0). The back is hidden. */
function box(): THREE.InstancedBufferGeometry {
  const l = -0.5;
  const r = 0.5;
  const faces: number[][][] = [
    [
      [l, 0, 0],
      [r, 0, 0],
      [r, 1, 0],
      [l, 1, 0],
    ],
    [
      [l, 1, 0],
      [r, 1, 0],
      [r, 1, -1],
      [l, 1, -1],
    ],
    [
      [l, 0, -1],
      [l, 0, 0],
      [l, 1, 0],
      [l, 1, -1],
    ],
    [
      [r, 0, 0],
      [r, 0, -1],
      [r, 1, -1],
      [r, 1, 0],
    ],
    [
      [l, 0, -1],
      [r, 0, -1],
      [r, 0, 0],
      [l, 0, 0],
    ],
  ];
  // the tail looks like the head
  const kind = [0, 1, 2, 3, 1];
  const corner = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ];
  const position: number[] = [];
  const face: number[] = [];
  const index: number[] = [];
  faces.forEach((corners, f) => {
    corners.forEach((p, i) => {
      position.push(...p);
      face.push(kind[f], ...corner[i]);
    });
    const k = f * 4;
    index.push(k, k + 1, k + 2, k, k + 2, k + 3);
  });
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(position, 3)
  );
  geometry.setAttribute("aFace", new THREE.Float32BufferAttribute(face, 3));
  geometry.setIndex(index);
  return geometry;
}

const SPINES = art.spines.rects.map((rect) => uvOf(rect, art.spines.size));

export class Books implements Filled {
  readonly meshes: THREE.Mesh[];
  readonly picked = new THREE.Vector4(-1, 0, 0, 0);
  readonly sought = new THREE.Vector2(-1, 0);
  /** The books that are not on the shelves of a cell. */
  missing: (cell: Cell) => Set<number> | null = () => null;
  private readonly parts: [
    THREE.InstancedBufferAttribute,
    (book: Book, wall: number, gone: boolean) => number[]
  ][];

  constructor(cells: Cells, spines: THREE.Texture) {
    const geometry = box();
    const add = (
      name: string,
      size: number,
      write: (book: Book, wall: number, gone: boolean) => number[]
    ) => {
      const attribute = new THREE.InstancedBufferAttribute(
        new Float32Array(ROOM_BOOKS * SLOTS * size),
        size
      );
      geometry.setAttribute(name, attribute);
      return [attribute, write] as typeof this.parts[number];
    };
    this.parts = [
      add("iPlace", 4, (b) => [b.t, b.y, b.roll, SPINE_DEPTH - b.inset]),
      add("iSize", 4, (b, wall) => [b.width, b.height, b.depth, wall]),
      add("iRect", 4, (b) => SPINES[b.spine]),
      add("iTint", 1, (b, _, gone) => [gone ? -1 : b.tint]),
    ];
    cells.attach(geometry, ROOM_BOOKS);
    cells.add(this);

    const uniforms = {
      tSpines: { value: spines },
      uPages: {
        value: new THREE.Vector4(...uvOf(art.spines.pages, art.spines.size)),
      },
      uPicked: { value: this.picked },
      uSought: { value: this.sought },
    };
    this.meshes = [false, true].map((ghost) => {
      const side = ghost ? THREE.DoubleSide : THREE.FrontSide;
      const mesh = new THREE.Mesh(
        geometry,
        inkMaterial({ vertex, fragment, uniforms, ghost, side })
      );
      mesh.frustumCulled = false;
      mesh.renderOrder = ghost ? 6 : 0;
      return mesh;
    });
  }

  fill(slot: number, cell: Cell): void {
    const { room } = cell;
    const missing = this.missing(cell);
    const first = slot * ROOM_BOOKS;
    for (const [attribute, write] of this.parts) {
      const { itemSize } = attribute;
      room.books.forEach((book, i) =>
        attribute.array.set(
          write(book, Math.floor(i / (ROOM_BOOKS / 4)), !!missing?.has(i)),
          (first + i) * itemSize
        )
      );
      attribute.addUpdateRange(first * itemSize, ROOM_BOOKS * itemSize);
      attribute.needsUpdate = true;
    }
  }
}
