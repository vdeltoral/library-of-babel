/*
  Pen lines along the edges of things. Each is a strip that always faces the
  viewer and swells and wavers like a stroke of a dip pen.
*/

import * as THREE from "three";
import { Point } from "./builder";
import { inkMaterial } from "./ink";

const SEGMENTS = 6;

export class InkLines {
  private readonly from: number[] = [];
  private readonly to: number[] = [];
  /** width, side, seed */
  private readonly look: number[] = [];
  /** 0 to 1 along the line, and -1 or 1 across it */
  private readonly place: number[] = [];
  private readonly index: number[] = [];
  private count = 0;

  add(from: Point, to: Point, width: number, side = -1): this {
    const base = this.place.length / 2;
    const seed = (this.count++ * 0.618) % 1;
    for (let i = 0; i <= SEGMENTS; i++)
      for (const across of [-1, 1]) {
        this.from.push(...from);
        this.to.push(...to);
        this.look.push(width, side, seed);
        this.place.push(i / SEGMENTS, across);
      }
    for (let i = 0; i < SEGMENTS; i++) {
      const k = base + i * 2;
      this.index.push(k, k + 1, k + 3, k, k + 3, k + 2);
    }
    return this;
  }

  build(): THREE.InstancedBufferGeometry {
    const geometry = new THREE.InstancedBufferGeometry();
    const add = (name: string, data: number[], size: number) =>
      geometry.setAttribute(name, new THREE.Float32BufferAttribute(data, size));
    add("position", this.from, 3);
    add("aTo", this.to, 3);
    add("aLook", this.look, 3);
    add("aPlace", this.place, 2);
    geometry.setIndex(this.index);
    return geometry;
  }
}

const vertex = String.raw`
  in vec3 aTo;
  in vec3 aLook;
  in vec2 aPlace;

  void main() {
    vec3 span = aTo - position;
    float length_ = length(span);
    float s = aPlace.x;

    // pull the pen over the end, and start and finish thin
    vec3 along = span / max(length_, 0.001);
    vec3 local = position + along * mix(-0.03, length_ + 0.03, s);
    float swell = 0.62 + 0.5 * sin(3.14159 * clamp(s * 1.1, 0.0, 1.0))
                + 0.16 * sin(s * 9.0 + aLook.z * 40.0);

    place(local, aLook.y);
    vShade = 1.0;
    vStroke = vec2(dot(local, along), aLook.z * 7.0);

    vec4 a = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
    vec4 b = projectionMatrix * viewMatrix * vec4(vWorld + along, 1.0);
    vec2 aspect = vec2(projectionMatrix[1][1] / projectionMatrix[0][0], 1.0);
    vec2 dir = (b.xy - a.xy) * aspect;
    dir = length(dir) < 0.00001 ? vec2(1.0, 0.0) : normalize(dir);
    vec2 normal_ = vec2(-dir.y, dir.x) / aspect;
    float waver = (sin(s * 11.0 + aLook.z * 60.0) + sin(s * 5.0 + aLook.z * 23.0)) * 0.003;
    float half_ = aLook.x * 0.5 * swell;
    a.xy += normal_ * (aPlace.y * half_ + waver) * projectionMatrix[1][1];
    a.z -= 0.0006;
    gl_Position = a;
  }
`;

const fragment = String.raw`
  void main() {
    float ragged = trimEdges();
    if (vCell.w < 0.05) discard;
    outColor = finish(INK * (0.55 + ragged * 0.3), 1.0);
  }
`;

export const lineMaterial = (ghost = false) =>
  inkMaterial({ ghost, vertex, fragment, side: THREE.DoubleSide });
