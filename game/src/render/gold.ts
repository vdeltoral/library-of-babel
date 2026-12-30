/* A golden border: around the bookcase and the book that a search leads to. */

import * as THREE from "three";
import { CASES } from "../layout";
import { unitQuad } from "./builder";
import { inkMaterial } from "./ink";

const vertex = String.raw`
  uniform vec4 uBox;     // left, bottom, right, top on the wall
  uniform vec3 uWay;     // the wall's right
  uniform vec4 uFrom;    // its middle, moved out to the border; side
  uniform float uReach;
  out vec2 vAt;

  void main() {
    vec2 low = uBox.xy - uReach;
    vec2 high = uBox.zw + uReach;
    vAt = mix(low, high, position.xy + vec2(0.5, 0.0));
    place(uFrom.xyz + uWay * vAt.x + vec3(0.0, vAt.y, 0.0), uFrom.w);
    vShade = 1.0;
    vStroke = vAt;
  }
`;

const fragment = String.raw`
  uniform vec4 uBox;
  uniform float uReach;
  uniform float uLine;
  uniform float uStrength;
  in vec2 vAt;

  void main() {
    trimEdges();
    vec2 half_ = (uBox.zw - uBox.xy) * 0.5;
    vec2 q = abs(vAt - (uBox.xy + uBox.zw) * 0.5) - half_;
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    // drawn by hand: the line swells and thins
    float hand = 0.75 + 0.5 * texture(uNoise, vAt * 0.4 / max(uReach, 0.05)).b;
    float line = smoothstep(uLine * hand, uLine * hand * 0.45, abs(d));
    float glow = pow(max(0.0, 1.0 - abs(d) / uReach), 2.6);
    float light = uStrength * (1.0 - outside()) * vCell.w;
    float grain = 0.8 + 0.4 * texture(uNoise, gl_FragCoord.xy / 256.0).r;
    outColor = vec4((vec3(1.0, 0.76, 0.30) * line
                   + vec3(0.95, 0.56, 0.14) * glow * 0.55 * grain) * light, 1.0);
  }
`;

export class Gold {
  readonly mesh: THREE.Mesh;
  private readonly uniforms = {
    uBox: { value: new THREE.Vector4() },
    uWay: { value: new THREE.Vector3() },
    uFrom: { value: new THREE.Vector4() },
    uReach: { value: 0.3 },
    uLine: { value: 0.03 },
    uStrength: { value: 0 },
  };
  private readonly cell = new THREE.InstancedBufferAttribute(
    new Float32Array([0, 0, 0, 1]),
    4
  );

  constructor(reach: number, line: number) {
    const geometry = unitQuad();
    geometry.instanceCount = 1;
    geometry.setAttribute("iCell", this.cell);
    geometry.setAttribute(
      "iLamps",
      new THREE.InstancedBufferAttribute(new Float32Array(3), 3)
    );
    this.uniforms.uReach.value = reach;
    this.uniforms.uLine.value = line;
    this.mesh = new THREE.Mesh(
      geometry,
      inkMaterial({
        vertex,
        fragment,
        uniforms: this.uniforms,
        blend: "add",
        side: THREE.DoubleSide,
      })
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.mesh.visible = false;
  }

  hide(): void {
    this.mesh.visible = false;
  }

  /** `x` and `y` are the place of the room, `out` the distance from the wall. */
  show(
    wall: number,
    x: number,
    y: number,
    box: [number, number, number, number],
    out: number,
    strength: number
  ): void {
    const { centre, right, normal } = CASES[wall - 1];
    this.uniforms.uBox.value.set(...box);
    this.uniforms.uWay.value.set(right.x, 0, right.z);
    this.uniforms.uFrom.value.set(
      centre.x + normal.x * out,
      0,
      centre.z + normal.z * out,
      wall - 1
    );
    this.uniforms.uStrength.value = strength;
    this.cell.setXYZW(0, x, y, 0, 1);
    this.cell.needsUpdate = true;
    this.mesh.visible = strength > 0.01;
  }
}
