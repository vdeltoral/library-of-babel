/** The compact record that the browser uses to reconstruct a room. */
export const SPELLED =
  /^~(?:r([0-9a-v]{16})|s([0-9a-v]{16})([0-3])([a-z_0-5]+))$/;

/** A record includes a random seed. Identical records always get the same ID. */
export async function roomId(recipe: string): Promise<string> {
  const bytes = new TextEncoder().encode(recipe);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash, 0, 16), (n) =>
    n.toString(16).padStart(2, "0")
  ).join("");
}
