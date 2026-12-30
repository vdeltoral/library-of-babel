import * as THREE from "three";
import { shared } from "./render/ink";

export type Textures = Record<
  "floor" | "boards" | "walls" | "spines" | "props" | "librarian",
  THREE.Texture
>;

/** Everything the scene draws with. `progress` runs from 0 to 1. */
export async function loadTextures(
  anisotropy: number,
  progress: (done: number) => void
): Promise<Textures> {
  const loader = new THREE.TextureLoader();
  const names = {
    floor: "floor.webp",
    boards: "boards.webp",
    walls: "walls.webp",
    spines: "spines.webp",
    props: "props.webp",
    librarian: "librarian.webp",
    hatch: "hatch.png",
    noise: "noise.png",
  };
  const tiled = ["floor", "boards", "hatch", "noise"];
  let done = 0;
  const entries = await Promise.all(
    Object.entries(names).map(async ([name, file]) => {
      const texture = await loader.loadAsync(`/art/${file}`);
      // hatch and noise keep data in the alpha channel
      texture.premultiplyAlpha = name !== "hatch" && name !== "noise";
      texture.anisotropy = anisotropy;
      if (tiled.includes(name))
        texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      done++;
      progress(done / Object.keys(names).length);
      return [name, texture] as const;
    })
  );
  const { hatch, noise, ...rest } = Object.fromEntries(entries);
  shared.uHatch.value = hatch;
  shared.uNoise.value = noise;
  return rest as Textures;
}
