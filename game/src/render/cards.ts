/*
  Furniture and litter: flat drawings that stand up and face the viewer, lie on
  the floor or lean on a wall. Each also has a shadow, and some have a halo.
*/

import * as THREE from "three";
import { Cell, Cells, Filled, SLOTS } from "../cells";
import { Item, LADDER_FOOT, MAX_ITEMS, Pose } from "../decor";
import { art, CASES, LAMPS, LAMP_HEIGHT, uvOf, Vec2 } from "../layout";
import { unitQuad } from "./builder";
import { inkMaterial } from "./ink";

const vec3s = (vectors: Vec2[]) =>
  `vec3[${vectors.length}](${vectors
    .map(({ x, z }) => `vec3(${x.toFixed(5)}, 0.0, ${z.toFixed(5)})`)
    .join(", ")})`;

const MOTHS = ["moth0", "moth1", "moth2", "moth3"] as const;

const attributes = String.raw`
  in vec4 iAt;    // place, pose
  in vec4 iSize;  // width, height, turn or wall, side
  in vec4 iRect;
  in vec4 iKind;  // glow, phase, scale, present
  out vec2 vUv;
  flat out float vGlow;
  flat out float vFade;
  flat out float vVeil;
  const vec3 LAMP[2] = ${vec3s(LAMPS)};
  const vec3 RIGHT[4] = ${vec3s(CASES.map((wall) => wall.right))};
  const vec3 NORMAL[4] = ${vec3s(CASES.map((wall) => wall.normal))};
  const vec4 AWAY = vec4(2.0, 2.0, 2.0, 1.0);
  uniform vec3 uFeet;

  // what stands in front of the librarian lets them show through
  float veil() {
    vec3 off = iAt.xyz + vec3(iCell.xy, 0.0) - uFeet;
    float near = dot(off, uToward);
    float beside = abs(dot(off, uRight)) - iSize.x * 0.5;
    return abs(off.y) < 1.0 ? smoothstep(0.0, 0.25, near)
      * smoothstep(3.4, 2.6, near) * smoothstep(0.45, 0.15, beside) : 0.0;
  }

  vec3 mothAt(float t) {
    vec3 lamp = LAMP[iKind.x < 1.5 ? 0 : 1];
    float a = t * 1.7 + sin(t * 2.3) * 1.4;
    float r = 0.34 + 0.16 * sin(t * 3.1);
    return lamp + vec3(cos(a) * r, ${LAMP_HEIGHT.toFixed(
      2
    )} - 0.2 + 0.24 * sin(t * 2.7) + 0.07 * sin(t * 9.0), sin(a) * r);
  }
`;

const vertex =
  attributes +
  String.raw`
  uniform vec4 uMoth[4];
  uniform vec2 uMothSize[4];
  // how far the moths of both lamps have fled, and which way
  uniform vec4 uScare[${SLOTS}];

  void main() {
    vec2 p = position.xy * iSize.xy;
    vec4 rect = iRect;
    vec3 local;
    float pose = iAt.w;
    float shade = 1.0;
    if (pose < 0.5) {
      local = iAt.xyz + uRight * p.x + vec3(0.0, p.y * uStretch, 0.0);
    } else if (pose < 1.5) {
      float s = sin(iSize.z), c = cos(iSize.z);
      p.y -= iSize.y * 0.5;
      local = iAt.xyz + vec3(p.x * c - p.y * s, 0.0, p.x * s + p.y * c);
      shade = 0.92;
    } else if (pose < 2.5) {
      int wall = int(iSize.z + 0.5);
      local = iAt.xyz + RIGHT[wall] * p.x
            + NORMAL[wall] * ${LADDER_FOOT.toFixed(2)} * (1.0 - position.y)
            + vec3(0.0, p.y, 0.0);
    } else {
      float t = uTime + iKind.y * 60.0;
      vec4 scare = uScare[gl_InstanceID / ${MAX_ITEMS}];
      bool first = iKind.x < 1.5;
      float gone = first ? scare.x : scare.y;
      float way = (first ? scare.z : scare.w) + (iKind.y - 0.5) * 1.8;
      int frame = int(mod(t * 16.0, 4.0));
      rect = uMoth[frame];
      p = position.xy * uMothSize[frame] * iKind.z;
      p *= smoothstep(1.0, 0.7, gone);
      local = mothAt(t) + uRight * p.x + vec3(0.0, p.y * uStretch, 0.0)
            + vec3(cos(way), 0.0, sin(way)) * gone * (0.6 + 1.9 * gone)
            + vec3(0.0, gone * 2.3 + 0.22 * sin(gone * 17.0) * gone, 0.0);
    }
    place(local, iSize.w);
    if (iKind.w < 0.5) gl_Position = AWAY;
    vUv = mix(rect.xy, rect.zw, position.xy + vec2(0.5, 0.0));
    vGlow = pose > 2.5 ? 9.0 : iKind.x;
    vShade = shade;
    vFade = pose > 1.5 && pose < 2.5 ? 1.0 : 0.0;
    vVeil = pose < 0.5 ? veil() : 0.0;
    vStroke = p + iKind.y * 9.0;
  }
`;

const fragment = String.raw`
  uniform sampler2D tProps;
  in vec2 vUv;
  flat in float vGlow;
  flat in float vFade;
  flat in float vVeil;

  void main() {
    vec4 drawn = texture(tProps, vUv);
    if (drawn.a < 0.04) discard;
    float ragged = trimEdges();
    // a ladder gives way to the books behind it
    if (vFade * uOpen > ragged * 0.7 + 0.15) discard;
    vec3 albedo = drawn.rgb / drawn.a;
    float own = 0.0;
    if (vGlow > 8.0) own = 0.62 * vCell.w;
    else if (vGlow > 0.5) {
      float hot = smoothstep(0.62, 0.86, albedo.r) * smoothstep(0.38, 0.6, albedo.g);
      if (vGlow > 2.5) own = hot * smoothstep(1.6, 2.4, albedo.r / max(albedo.b, 0.05)) * (0.9 + 0.1 * sin(uTime * 13.0 + vWorld.x));
      else own = hot * (0.25 + 0.95 * (vGlow < 1.5 ? vLamps.x : vLamps.y));
      own *= vCell.w * 1.15;
    }
    outColor = finish(ink(albedo, 1.0, own, ragged), cutout(drawn.a) * (1.0 - 0.6 * vVeil));
  }
`;

const shadowVertex =
  attributes +
  String.raw`
  out vec2 vDisc;

  void main() {
    float pose = iAt.w;
    float r = iSize.x * (pose < 1.5 ? 0.62 : 0.5);
    vec3 centre = iAt.xyz - uToward * iSize.x * 0.12;
    vDisc = (position.xy - vec2(0.0, 0.5)) * 2.0;
    place(centre + vec3(vDisc.x * r, 0.012, vDisc.y * r), -1.0);
    if (iKind.w < 0.5 || pose > 0.5) gl_Position = AWAY;
    vUv = vDisc;
    vGlow = 0.0;
    vShade = 1.0;
    vStroke = vDisc;
  }
`;

const shadowFragment = String.raw`
  in vec2 vUv;
  flat in float vGlow;

  void main() {
    trimEdges();
    float d = length(vUv) + (texture(uNoise, vWorld.xz * 0.3).b - 0.5) * 0.3;
    outColor = vec4(0.0, 0.0, 0.0, 0.62 * smoothstep(1.0, 0.35, d));
  }
`;

const haloVertex =
  attributes +
  String.raw`
  void main() {
    vec2 disc = (position.xy - vec2(0.0, 0.5)) * 2.0;
    bool flame = iKind.x > 2.5;
    float r = flame ? 0.55 : 1.45;
    float high = flame ? iSize.y * 0.85 * uStretch : iSize.y * 0.765 * uStretch;
    vec3 centre = iAt.xyz + vec3(0.0, high, 0.0) + uToward * 0.3;
    place(centre + uRight * disc.x * r + vec3(0.0, disc.y * r * uStretch, 0.0), iSize.w);
    if (iKind.x < 0.5 || iKind.w < 0.5 || iAt.w > 2.5) gl_Position = AWAY;
    vVeil = veil();
    vUv = disc;
    vGlow = iKind.x;
    vShade = 1.0;
    vStroke = disc;
  }
`;

const haloFragment = String.raw`
  in vec2 vUv;
  flat in float vGlow;
  flat in float vVeil;

  void main() {
    trimEdges();
    float d = length(vUv);
    if (d >= 1.0) discard;
    float light = vGlow > 2.5 ? 0.8 + 0.12 * sin(uTime * 13.0 + vWorld.x)
                : vGlow > 1.5 ? vLamps.y : vLamps.x;
    float grain = 0.75 + 0.5 * texture(uNoise, gl_FragCoord.xy / 256.0).r;
    float glow = pow(1.0 - d, 2.4) * light * vCell.w * grain * (1.0 - outside()) * (1.0 - 0.8 * vVeil);
    outColor = vec4(vec3(0.60, 0.36, 0.13) * glow * 0.75, 1.0);
  }
`;

const RECTS = Object.fromEntries(
  Object.entries(art.props.rects).map(([kind, rect]) => [
    kind,
    uvOf(rect, art.props.size),
  ])
);

/** Width and height of a drawing in metres. */
export function sizeOf(kind: Item["kind"]): [number, number] {
  const [, , w, h] = art.props.rects[kind];
  const height = art.props.heights[kind];
  return [(height * w) / h, height];
}

export class Cards implements Filled {
  readonly meshes: THREE.Mesh[];
  private readonly parts: [
    THREE.InstancedBufferAttribute,
    (item: Item, i: number) => number[]
  ][];

  constructor(cells: Cells, props: THREE.Texture, scare: Float32Array) {
    const geometry = unitQuad();
    const add = (
      name: string,
      write: (item: Item, i: number) => number[]
    ): typeof this.parts[number] => {
      const attribute = new THREE.InstancedBufferAttribute(
        new Float32Array(MAX_ITEMS * SLOTS * 4),
        4
      );
      geometry.setAttribute(name, attribute);
      return [attribute, write];
    };
    this.parts = [
      add("iAt", (o, i) => [
        o.x,
        o.pose === Pose.Flat ? 0.004 + i * 0.0012 : o.y,
        o.z,
        o.pose,
      ]),
      add("iSize", (o) => {
        const [w, h] = sizeOf(o.kind);
        return [w * o.scale, h * o.scale, o.turn, o.side];
      }),
      add("iRect", (o) => {
        const [u0, v0, u1, v1] = RECTS[o.kind];
        return o.flip ? [u1, v0, u0, v1] : [u0, v0, u1, v1];
      }),
      add("iKind", (o, i) => [
        o.glow,
        o.pose === Pose.Moth ? o.turn : (i * 0.37) % 1,
        o.scale,
        1,
      ]),
    ];
    cells.attach(geometry, MAX_ITEMS);
    cells.add(this);

    const moth0 = art.props.rects.moth0;
    const metre = art.props.heights.moth0 / moth0[3];
    const uniforms = {
      tProps: { value: props },
      uScare: { value: scare },
      uMoth: { value: MOTHS.map((m) => new THREE.Vector4(...RECTS[m])) },
      uMothSize: {
        value: MOTHS.map(
          (m) =>
            new THREE.Vector2(
              art.props.rects[m][2] * metre,
              art.props.rects[m][3] * metre
            )
        ),
      },
    };
    const side = THREE.DoubleSide;
    const materials = [
      inkMaterial({ vertex, fragment, uniforms, cutout: true, side }),
      inkMaterial({
        vertex: shadowVertex,
        fragment: shadowFragment,
        blend: "darken",
        side,
      }),
      inkMaterial({
        vertex: haloVertex,
        fragment: haloFragment,
        blend: "add",
        side,
      }),
    ];
    this.meshes = materials.map((material, i) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.renderOrder = i === 2 ? 5 : i;
      return mesh;
    });
  }

  fill(slot: number, { decor }: Cell): void {
    const first = slot * MAX_ITEMS;
    for (const [attribute, write] of this.parts) {
      attribute.array.fill(0, first * 4, (first + MAX_ITEMS) * 4);
      decor.items.forEach((item, i) =>
        attribute.array.set(write(item, i), (first + i) * 4)
      );
      attribute.addUpdateRange(first * 4, MAX_ITEMS * 4);
      attribute.needsUpdate = true;
    }
  }
}
