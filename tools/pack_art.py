# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "pillow", "scipy"]
# ///
"""Build the game's textures from the drawings in art/.

    uv run tools/pack_art.py            # everything
    uv run tools/pack_art.py props      # one part

Writes the atlases to game/public/art and their layout to game/src/art.json.
"""

import json
import random
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "art"
OUT = ROOT / "game/public/art"
META = ROOT / "game/src/art.json"

GAP = 6  # empty pixels around a sprite, so that mipmaps do not mix neighbours


def load(name, lo=24, hi=225):
    """A drawing with its faint haze removed."""
    im = Image.open(SRC / f"{name}.webp").convert("RGBA")
    a = np.asarray(im).astype(np.float32)
    a[..., 3] = np.clip((a[..., 3] - lo) / (hi - lo), 0, 1) * 255
    return Image.fromarray(a.round().astype(np.uint8), "RGBA")


def trim(im):
    alpha = np.asarray(im)[..., 3] > 20
    ys, xs = np.where(alpha.any(1))[0], np.where(alpha.any(0))[0]
    return im.crop((int(xs[0]), int(ys[0]), int(xs[-1]) + 1, int(ys[-1]) + 1))


def grid(im, cols, rows):
    """Cut a sheet into its drawings: every blob goes to the cell it is centred in."""
    a = np.asarray(im)
    solid = ndimage.binary_dilation(a[..., 3] > 40, iterations=3)
    labels, n = ndimage.label(solid)
    cells = [[] for _ in range(cols * rows)]
    for i, box in enumerate(ndimage.find_objects(labels), 1):
        if (labels[box] == i).sum() < 120:
            continue
        cy = (box[0].start + box[0].stop) / 2 / a.shape[0]
        cx = (box[1].start + box[1].stop) / 2 / a.shape[1]
        cells[min(int(cy * rows), rows - 1) * cols + min(int(cx * cols), cols - 1)].append(i)
    out = []
    for ids in cells:
        part = a.copy()
        part[~np.isin(labels, ids)] = 0
        out.append(trim(Image.fromarray(part, "RGBA")))
    return out


def blobs(im, n):
    """The n largest separate drawings, left to right."""
    a = np.asarray(im)
    labels, _ = ndimage.label(ndimage.binary_dilation(a[..., 3] > 40, iterations=2))
    sizes = ndimage.sum_labels(a[..., 3] > 40, labels, range(1, labels.max() + 1))
    keep = sorted(np.argsort(sizes)[-n:] + 1, key=lambda i: ndimage.find_objects(labels)[i - 1][1].start)
    out = []
    for i in keep:
        part = a.copy()
        part[labels != i] = 0
        out.append(trim(Image.fromarray(part, "RGBA")))
    return out


def resize(im, w=None, h=None):
    """Scale with premultiplied alpha, so that edges keep their ink colour."""
    if w is None:
        w = im.width * h / im.height
    if h is None:
        h = im.height * w / im.width
    size = (max(1, round(w)), max(1, round(h)))
    a = np.asarray(im).astype(np.float32) / 255
    a[..., :3] *= a[..., 3:]
    planes = [Image.fromarray(a[..., k]).resize(size, Image.LANCZOS) for k in range(4)]
    b = np.stack([np.asarray(p) for p in planes], -1).clip(0, 1)
    b[..., :3] /= np.maximum(b[..., 3:], 1e-3)
    return Image.fromarray((b.clip(0, 1) * 255).round().astype(np.uint8), "RGBA")


def pack(items, width):
    """Shelf packing, tallest first."""
    x = y = shelf = 0
    rects = {}
    for name, im in sorted(items.items(), key=lambda kv: -kv[1].height):
        if x + im.width + 2 * GAP > width:
            x, y, shelf = 0, y + shelf, 0
        rects[name] = [x + GAP, y + GAP, im.width, im.height]
        x += im.width + 2 * GAP
        shelf = max(shelf, im.height + 2 * GAP)
    height = (y + shelf + 63) // 64 * 64
    sheet = Image.new("RGBA", (width, height))
    for name, im in items.items():
        sheet.paste(im, tuple(rects[name][:2]))
    return sheet, rects


def save(im, name, quality=86):
    path = OUT / f"{name}.webp"
    im.save(path, quality=quality, method=4, alpha_quality=95)
    print(f"{name:10} {im.width}x{im.height}  {path.stat().st_size // 1024} KB")


def floor_tile():
    """Planks. Each row is shifted by its own amount, or all joints line up."""
    im = Image.open(SRC / "floor.webp").convert("RGB").resize((1024, 1024), Image.LANCZOS)
    a = np.asarray(im).copy()
    dark = a.astype(np.float32).mean((1, 2))
    # the ink line between two planks is the darkest row near each eighth
    cuts = [0]
    for k in range(1, 8):
        c = k * 128
        cuts.append(c - 14 + int(np.argmin(dark[c - 14 : c + 14])))
    cuts.append(1024)
    rng = random.Random(7)
    rows = []
    for top, bottom in zip(cuts, cuts[1:]):
        strip = np.roll(a[top:bottom], rng.randrange(1024), axis=1)
        rows.append(np.asarray(Image.fromarray(strip).resize((1024, 128), Image.LANCZOS)))
    return Image.fromarray(np.concatenate(rows))


def board_tile():
    """The dark boards behind the shelves, from the plain part of the door wall."""
    im = load("walldoor").convert("RGB").crop((44, 500, 492, 700))
    a = np.asarray(im).astype(np.float32)
    dark = a.mean((0, 2))
    left = int(np.argmin(dark[:60]))
    right = a.shape[1] - 60 + int(np.argmin(dark[-60:]))
    a = a[:, left:right]
    # overlap top and bottom, so that it repeats without a seam
    n = 60
    t = np.linspace(0, 1, n)[:, None, None]
    a[:n] = a[:n] * t + a[-n:] * (1 - t)
    return Image.fromarray(a[:-n].astype(np.uint8)).resize((512, 192), Image.LANCZOS)


def hatch_tile(size=512):
    """Pen strokes in four densities, one per channel. White is bare paper."""
    rng = random.Random(3)
    channels = []
    for count, angles, width in (
        (150, (62,), 2.2),
        (230, (62, 58), 2.6),
        (330, (62, -48), 2.8),
        (520, (62, -48, 12), 3.2),
    ):
        big = Image.new("L", (size * 2, size * 2), 255)
        d = ImageDraw.Draw(big)
        for _ in range(count):
            x, y = rng.uniform(0, size * 2), rng.uniform(0, size * 2)
            angle = np.radians(rng.choice(angles) + rng.gauss(0, 4))
            length = rng.uniform(70, 230)
            bend = rng.uniform(-14, 14)
            points = []
            for k in range(9):
                s = k / 8
                px = x + np.cos(angle) * length * s - np.sin(angle) * bend * np.sin(np.pi * s)
                py = y - np.sin(angle) * length * s - np.cos(angle) * bend * np.sin(np.pi * s)
                points.append((px, py, width * (0.45 + 1.1 * np.sin(np.pi * min(1, s * 1.15 + 0.05)))))
            for ox in (-size * 2, 0, size * 2):
                for oy in (-size * 2, 0, size * 2):
                    for (x0, y0, w0), (x1, y1, w1) in zip(points, points[1:]):
                        d.line((x0 + ox, y0 + oy, x1 + ox, y1 + oy), fill=0, width=max(1, round((w0 + w1) / 2 * 1.6)))
        wrap = np.asarray(big).astype(np.float32)
        wrap = ndimage.gaussian_filter(wrap, 0.9, mode="wrap")
        channels.append(Image.fromarray(wrap.astype(np.uint8)).resize((size, size), Image.BOX))
    return Image.merge("RGBA", channels)


def noise_tile(size=256):
    """Paper grain, blotches, ragged-edge noise and flicker noise, one per channel."""
    rng = np.random.default_rng(5)

    def octave(sigma):
        n = ndimage.gaussian_filter(rng.standard_normal((size, size)), sigma, mode="wrap")
        return (n - n.mean()) / n.std()

    fibres = octave((0.5, 2.2)) * 0.6 + octave((2.2, 0.5)) * 0.6 + octave(0.6) * 0.7
    blotch = octave(22) + octave(9) * 0.5 + octave(4) * 0.25
    ragged = octave(7) + octave(2.6) * 0.7 + octave(1) * 0.35
    planes = [fibres, blotch, ragged, octave(3)]
    out = [np.clip(p / p.std() * 0.17 + 0.5, 0, 1) * 255 for p in planes]
    return Image.fromarray(np.stack(out, -1).astype(np.uint8), "RGBA")


def lossless(im, name):
    path = OUT / f"{name}.png"
    im.save(path, optimize=True)
    print(f"{name:10} {im.width}x{im.height}  {path.stat().st_size // 1024} KB")


def make_tiles():
    save(floor_tile(), "floor", 84)
    save(board_tile(), "boards", 84)
    lossless(hatch_tile(), "hatch")
    lossless(noise_tile(), "noise")


def south_walls():
    """The wall across from the stairs: around a mirror, or with a fireplace."""
    wall = load("wallhall")
    w, h = wall.size
    x = lambda t: round(t * w / 1200)
    y = lambda t: round(t * h / 900)
    # one panel of the wainscot with the boards above it, repeated
    panel = wall.crop((x(20), 0, x(100), h))
    plain = wall.copy()
    for left in range(100, 341, 80):
        plain.paste(panel, (x(left), 0))
    plain.paste(wall.crop((x(340), 0, w, h)), (x(340), 0))
    mirror = plain.copy()
    skirting = wall.crop((x(20), y(862), x(100), h))
    for left in range(390, 800, 80):
        mirror.paste(skirting.crop((0, 0, min(x(80), x(812) - x(left)), skirting.height)), (x(left), y(862)))
    hearth = plain.copy()
    for left in range(340, 900, 80):
        hearth.paste(panel.crop((0, 0, min(x(80), x(922) - x(left)), h)), (x(left), 0))
    fire = resize(trim(load("fireplace")), w=x(620))
    hearth.alpha_composite(fire, ((w - fire.width) // 2, h - fire.height))
    return mirror, hearth


def make_walls():
    """Flat walls, drawn as cut-outs."""
    # the three walls of a hallway stay the same size, so nothing is trimmed
    mirror, hearth = south_walls()
    walls = {
        "case": trim(load("wallcase", 165, 240)),
        "door": trim(load("walldoor")),
        "hall": load("wallhall"),
        "mirror": mirror,
        "hearth": hearth,
        "railing": resize(trim(load("railing")), w=1100),
    }
    sheet, rects = pack(walls, 3200)
    save(sheet, "walls")
    return {"size": sheet.size, "rects": rects}


def make_spines():
    """32 spines, all cut to the same cell, and the head of a closed book."""
    spines = grid(load("spines1"), 8, 2) + grid(load("spines2"), 8, 2)
    cell_w, cell_h, cols = 144, 400, 11
    sheet = Image.new("RGBA", (cols * (cell_w + 2 * GAP), 3 * (cell_h + 2 * GAP)))

    def place(i):
        return [
            (i % cols) * (cell_w + 2 * GAP) + GAP,
            (i // cols) * (cell_h + 2 * GAP) + GAP,
            cell_w,
            cell_h,
        ]

    ink = np.array([18, 13, 11], np.float32)
    for i, spine in enumerate(spines):
        a = np.asarray(resize(spine, cell_w, cell_h)).astype(np.float32)
        alpha = a[..., 3:] / 255
        a[..., :3] = a[..., :3] * alpha + ink * (1 - alpha)
        a[..., 3] = 255
        sheet.paste(Image.fromarray(a.astype(np.uint8), "RGBA"), tuple(place(i)[:2]))
    sheet.paste(page_block(cell_w, cell_h), tuple(place(32)[:2]))
    save(sheet.convert("RGB"), "spines", 88)
    return {"size": sheet.size, "rects": [place(i) for i in range(32)], "pages": place(32)}


# height on screen, in metres
HEIGHTS = dict(
    lamp=1.85, stack=0.95, lectern=1.3, candles=0.85, ladder=2.3, stool=0.75,
    armchair=1.35, sphere=1.3, clock=2.35, papers=0.55, crate=0.95, bucket=1.1,
    pages=0.9, openbook=0.45, rug=1.9, ink=0.7, scraps=0.6, closedbook=0.5,
    moth0=0.2, moth1=0.2, moth2=0.2, moth3=0.2,
    flame0=0.78, flame1=0.78, flame2=0.78, flame3=0.78,
)  # fmt: skip


def make_props():
    """Things that stand or lie in a room."""
    props = {}
    for sheet, names in (
        ("props1", "lamp stack lectern candles ladder stool"),
        ("props2", "armchair sphere clock papers crate bucket"),
        ("decals", "pages openbook rug ink scraps closedbook"),
    ):
        props |= dict(zip(names.split(), grid(load(sheet), 3, 2)))
    props |= {f"moth{i}": im for i, im in enumerate(blobs(load("moth"), 4))}

    # four frames of a fire, all standing on the same line
    flames = [trim(im) for im in grid(load("flames"), 4, 1)]
    tall = max(im.height for im in flames)
    wide = max(im.width for im in flames)
    for i, im in enumerate(flames):
        frame = Image.new("RGBA", (wide, tall))
        frame.paste(im, ((wide - im.width) // 2, tall - im.height))
        props[f"flame{i}"] = frame

    # the moth keeps one scale through its four frames
    moth = max(props[f"moth{i}"].height for i in range(4))
    items = {}
    for name, im in props.items():
        small = name.startswith("moth")
        h = HEIGHTS[name] * (420 if small else 260)
        if name.startswith("moth"):
            h *= im.height / moth
        items[name] = resize(im, h=h)
    sheet, rects = pack(items, 2048)
    save(sheet, "props")
    return {"size": sheet.size, "rects": rects, "heights": HEIGHTS}


def centred(im):
    """Pad a figure, so that the hem of its coat is in the middle."""
    solid = np.asarray(im)[-im.height // 12 :, :, 3] > 128
    xs = np.where(solid.any(0))[0]
    middle = (int(xs[0]) + int(xs[-1])) / 2
    half = round(max(middle, im.width - middle))
    out = Image.new("RGBA", (2 * half, im.height))
    out.paste(im, (round(half - middle), 0))
    return out


def sleeve(im):
    """An arm without the ink line at its top, so that it grows out of the coat."""
    a = np.asarray(im).astype(np.float32).copy()
    n = round(im.height * 0.13)
    a[:n, :, 3] *= np.clip((np.arange(n) / n - 0.3) / 0.7, 0, 1)[:, None]
    return Image.fromarray(a.astype(np.uint8), "RGBA")


def make_librarian():
    """The librarian, in pieces. Hat, head and coat are one piece."""
    bodies = [centred(im) for im in blobs(load("bodies"), 3)]
    leg, shoe, shoe_front, arm, fist, lantern = blobs(load("limbs"), 6)
    arm, fist = sleeve(arm), sleeve(fist)
    extras = grid(load("extras"), 3, 2)
    parts = {
        "bodyFront": (bodies[0], 0.9),
        "bodySide": (bodies[1], 0.9),
        "bodyBack": (bodies[2], 0.9),
        "armful7": (extras[2], 0.62),
        "armful4": (extras[3], 0.62),
        "sheet": (extras[5], 0.5),
        "leg": (leg, 0.55),
        "shoeSide": (shoe, 0.62),
        "shoeFront": (shoe_front, 0.62),
        "arm": (arm, 0.62),
        "fist": (fist, 0.62),
        "lantern": (lantern, 0.75),
    }
    names = "book hook burning fly0 fly1 fly2".split()
    big = ("book", "hook")
    parts |= {k: (im, 0.7 if k in big else 0.42) for k, im in zip(names, grid(load("props3"), 3, 2))}
    # sitting, looking down, crowing, about to leave, and four beats of the wings
    parts |= {f"raven{i}": (im, 0.72) for i, im in enumerate(grid(load("raven"), 4, 2))}
    items = {k: resize(im, h=im.height * scale) for k, (im, scale) in parts.items()}
    sheet, rects = pack(items, 1280)
    save(sheet, "librarian", 90)
    return {"size": sheet.size, "rects": rects}


def make_menu():
    """The main menu: a view down the shaft, the librarian, and the name."""
    back = Image.open(SRC / "menuback.webp").convert("RGB")
    # without the ragged frame around it
    w, h = back.size
    save(back.crop((22, 20, w - 24, h - 22)), "menu-back", 82)
    save(resize(trim(load("menufront")), h=1150), "menu-front", 84)
    save(resize(trim(load("logo")), w=1240), "logo", 86)
    save(resize(trim(grid(load("extras"), 3, 2)[5]), w=150), "menu-page", 84)


ICONS = (
    "search random bookmark share sound mute turnLeft turnRight "
    "take up down close open volume compass next"
).split()


def running(foot):
    """A foot in the air, with the lines of its speed behind it."""
    foot = trim(foot.rotate(-24, Image.BICUBIC, expand=True))
    foot = resize(foot, h=800)
    w, h = foot.width + 150, 800
    im = Image.new("RGBA", (w, h))
    d = ImageDraw.Draw(im)

    def stroke(x0, x1, y, thick):
        # thin where it starts, thick near the foot
        for grow, colour in ((24, (24, 16, 13, 255)), (0, (233, 205, 150, 255))):
            top = [(x0 - grow, y), (x1, y - thick / 2 - grow)]
            low = [(x1, y + thick / 2 + grow), (x0 - grow, y + grow * 0.6)]
            d.polygon(top + low, fill=colour)
            r = thick / 2 + grow
            d.ellipse((x1 - r, y - r, x1 + r, y + r), fill=colour)

    stroke(60, 350, 130, 74)
    stroke(20, 235, 330, 80)
    stroke(40, 185, 540, 70)
    im.alpha_composite(foot, (w - foot.width, 0))
    return im


def make_interface():
    book = resize(trim(load("uibook")), w=1500)
    save(book, "book", 84)
    save(book.crop((750, 0, 1500, book.height)), "page", 84)
    save(resize(trim(load("uipanel")), w=1200), "panel", 84)
    make_menu()
    icons = dict(zip(ICONS, grid(load("icons"), 4, 4)))
    del icons["sound"], icons["mute"]
    # what can be done with a book in the arm
    book, _, burning, thrown, _, _ = grid(load("props3"), 3, 2)
    extras = grid(load("extras"), 3, 2)
    icons |= {"carry": book, "burn": burning, "throw": thrown}
    icons |= {"menu": extras[0], "point": extras[1], "shelf": extras[2]}
    foot, hand = blobs(load("foot"), 2)
    icons |= {"walk": running(foot), "warm": hand}
    quill, scroll = blobs(load("notes"), 2)
    icons |= {"words": quill, "reference": scroll}
    for name, im in icons.items():
        box = max(im.size)
        square = Image.new("RGBA", (box, box))
        square.paste(im, ((box - im.width) // 2, (box - im.height) // 2))
        resize(square, w=144).save(OUT / f"icon-{name}.webp", quality=88, method=4)


def page_block(w, h):
    """The head of a closed book: a cover around a block of pages."""
    rng = random.Random(11)
    im = Image.new("RGB", (w, h), (30, 20, 17))
    d = ImageDraw.Draw(im)
    d.rectangle((12, 16, w - 13, h - 1), fill=(203, 176, 130))
    for x in range(16, w - 16, 5):
        shade = rng.randrange(-34, 10)
        points = [(x + rng.uniform(-1.2, 1.2), y) for y in range(18, h, 26)]
        d.line(points, fill=(150 + shade, 122 + shade, 82 + shade), width=2)
    return im.filter(ImageFilter.GaussianBlur(0.6)).convert("RGBA")


def make(name):
    return name, globals()[f"make_{name}"]()


def main():
    names = sys.argv[1:] or ["walls", "tiles", "spines", "props", "librarian", "interface"]
    OUT.mkdir(parents=True, exist_ok=True)
    meta = json.loads(META.read_text()) if META.exists() else {}
    with ProcessPoolExecutor(2) as pool:
        meta |= {name: layout for name, layout in pool.map(make, names) if layout}
    META.write_text(json.dumps(meta, separators=(",", ":"), sort_keys=True) + "\n")


if __name__ == "__main__":
    main()
