/* The scene and the renderer. */

import * as THREE from "three";
import { View } from "./camera";
import { Cells } from "./cells";
import { Moths } from "./moths";
import { Books } from "./render/books";
import { Cards } from "./render/cards";
import { Gold } from "./render/gold";
import { hallMeshes } from "./render/hall";
import { DARK, shared } from "./render/ink";
import { Librarian } from "./render/librarian";
import { lineMaterial } from "./render/lines";
import { buildShell, cutoutMaterial, shellMaterial } from "./render/shell";
import { Textures } from "./textures";

/** Radius of the visible disc and its soft edge, in metres. */
const IRIS = 6.6;
const IRIS_EDGE = 2.6;

export class Stage {
  readonly view = new View();
  readonly cells = new Cells();
  readonly moths = new Moths();
  readonly books: Books;
  readonly librarian: Librarian;
  readonly reflection: Librarian;
  /** Borders of the bookcase and the book that were looked for, and of the
   * book that is pointed at. */
  readonly gold = {
    wall: new Gold(0.55, 0.05),
    book: new Gold(0.075, 0.011),
    pointed: new Gold(0.05, 0.008),
  };
  /** 1 is the usual circle of light, 0 is dark, more shows everything. */
  iris = 0;
  /** The black circle of old films: 1 is open, 0 is closed. */
  film = 1;
  private readonly scene = new THREE.Scene();
  private quality = 1;
  private slow = 0;
  private frames = 0;

  constructor(private readonly renderer: THREE.WebGLRenderer, t: Textures) {
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.setClearColor(DARK, 1);

    const { cells, scene } = this;
    const shell = buildShell();
    for (const [geometry, ...materials] of [
      [shell.floor, shellMaterial(t.floor, t.boards)],
      [shell.cut, cutoutMaterial(t.walls), cutoutMaterial(t.walls, true)],
      [shell.lines.build(), lineMaterial()],
    ] as const) {
      cells.attach(geometry, 1);
      materials.forEach((material, ghost) => {
        const mesh = new THREE.Mesh(geometry, material);
        mesh.frustumCulled = false;
        mesh.renderOrder = ghost ? 6 : 0;
        scene.add(mesh);
      });
    }
    // the stairs, and what is seen of them when they stand in front
    const depth = shellMaterial(t.floor, t.boards, true);
    depth.colorWrite = false;
    depth.depthWrite = true;
    const outline = shell.stairLines.build();
    for (const geometry of [shell.stairs, outline]) cells.attach(geometry, 1);
    for (const [geometry, material, order] of [
      [shell.stairs, shellMaterial(t.floor, t.boards), 0],
      [outline, lineMaterial(), 0],
      [shell.stairs, depth, 6],
      [shell.stairs, shellMaterial(t.floor, t.boards, true), 7],
      [outline, lineMaterial(true), 7],
    ] as const) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      scene.add(mesh);
    }
    this.books = new Books(cells, t.spines);
    this.librarian = new Librarian(t.librarian);
    this.reflection = new Librarian(t.librarian, t.walls);
    scene.add(
      ...this.books.meshes,
      ...hallMeshes(cells, t),
      ...new Cards(cells, t.props, this.moths.scare).meshes,
      ...this.librarian.meshes,
      ...this.reflection.meshes,
      ...Object.values(this.gold).map(({ mesh }) => mesh)
    );
  }

  resize(width: number, height: number): void {
    this.view.width = width;
    this.view.height = height;
    const ratio = Math.min(window.devicePixelRatio, 2) * this.quality;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height, false);
  }

  /** Draw fewer pixels on a device that cannot keep up. */
  private adapt(seconds: number): void {
    if (seconds > 0.2 || ++this.frames < 90) return;
    this.slow += ((seconds > 0.0235 ? 1 : 0) - this.slow) * 0.02;
    if (this.slow > 0.6 && this.quality > 0.55) {
      this.quality *= 0.82;
      this.slow = 0;
      this.frames = 0;
      this.resize(this.view.width, this.view.height);
    }
  }

  render(seconds: number): void {
    this.adapt(seconds);
    const { view, librarian } = this;
    const ratio = this.renderer.getPixelRatio();
    view.apply();
    const scale = view.scale * ratio;
    shared.uScale.value = scale;
    const { x, y } = view.project(
      librarian.at.x,
      librarian.at.y + 1.1,
      librarian.at.z
    );
    const open = shared.uOpen.value;
    const cx = x + (view.width / 2 - x) * open;
    const cy = y + (view.height / 2 - y) * open;
    shared.uIris.value.set(
      cx * ratio,
      (view.height - cy) * ratio,
      IRIS * scale * (this.iris + open * 3) -
        (1 - Math.min(1, this.iris)) * IRIS_EDGE * scale,
      IRIS_EDGE * scale
    );
    const fx = x * ratio;
    const fy = (view.height - y) * ratio;
    const w = view.width * ratio;
    const h = view.height * ratio;
    const corner = Math.hypot(Math.max(fx, w - fx), Math.max(fy, h - fy));
    shared.uFilm.value.set(
      fx,
      fy,
      this.film >= 1 ? 1e6 : this.film * corner - 2
    );
    this.renderer.render(this.scene, view.camera);
  }
}
