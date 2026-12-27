"""Draws Myzone's space artwork (backgrounds, planets, moons, app icon).

Everything is generated here from noise and simple light models, so there are no
third-party pictures in the app. Run:  python3 scripts/art/make_art.py
Outputs to src/renderer/src/assets/cosmos, build/, resources/, installer/ and pwa-public/icons.
"""
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'src/renderer/src/assets/cosmos')
os.makedirs(OUT, exist_ok=True)


def hx(s):
    s = s.lstrip('#')
    return np.array([int(s[i:i + 2], 16) for i in (0, 2, 4)], np.float32) / 255


def noise(h, w, rng, base=3, octaves=6, gain=0.55, wrap=False):
    """Smooth cloud noise, 0..1. `wrap` makes the left and right edges meet (for spheres)."""
    out = np.zeros((h, w), np.float32)
    amp = 1.0
    for o in range(octaves):
        n = base * 2 ** o
        gh, gw = max(2, int(n * h / w) + 2), n + 1
        g = rng.random((gh, gw)).astype(np.float32)
        if wrap:
            g[:, -1] = g[:, 0]
        img = Image.fromarray(g, 'F').resize((w, h), Image.BICUBIC)
        out += amp * np.asarray(img)
        amp *= gain
    out -= out.min()
    return out / out.max()


def smooth(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    return a + (b - a) * t[..., None]


def screen(base, col, a):
    return 1 - (1 - base) * (1 - col * a[..., None])


def save(arr, name, quality=88, alpha=None):
    rgb = (np.clip(arr, 0, 1) * 255 + 0.5).astype(np.uint8)
    if alpha is not None:
        rgb = np.dstack([rgb, (np.clip(alpha, 0, 1) * 255 + 0.5).astype(np.uint8)])
    Image.fromarray(rgb).save(os.path.join(OUT, name), quality=quality, method=5)


def stars(img, rng, n, strength=1.0, tint=None, glow=8, region=None):
    """Mostly faint pinpoints, with a few that glow."""
    h, w, _ = img.shape
    lay = np.zeros((h, w), np.float32)
    ys, xs = rng.integers(0, h, n), rng.integers(0, w, n)
    b = rng.random(n) ** 5 * 0.9 + 0.12
    if region is not None:
        b = b * region[ys, xs]
    lay[ys, xs] = np.maximum(lay[ys, xs], b)
    big = np.argsort(-b)[:glow]
    im = Image.fromarray((np.clip(lay, 0, 1) * 255).astype(np.uint8))
    soft = np.asarray(im.filter(ImageFilter.GaussianBlur(0.8)), np.float32) / 255
    halo = Image.new('L', (w, h), 0)
    d = ImageDraw.Draw(halo)
    for i in big:
        d.ellipse([xs[i] - 2, ys[i] - 2, xs[i] + 2, ys[i] + 2], fill=255)
    halo = np.asarray(halo.filter(ImageFilter.GaussianBlur(5)), np.float32) / 255
    a = np.clip(lay * 0.9 + soft * 1.6 + halo * 1.5, 0, 1) * strength
    return screen(img, np.ones(3, np.float32) if tint is None else tint, a)


def galaxy(h, w, cx, cy, r, tilt, angle, rng, arms=2, twist=3.6):
    """Brightness of the arms, the core and the scattered stars of a tilted spiral galaxy."""
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    dx, dy = (x - cx) / r, (y - cy) / r
    ca, sa = np.cos(angle), np.sin(angle)
    u, v = dx * ca + dy * sa, (-dx * sa + dy * ca) / tilt
    rad = np.sqrt(u * u + v * v) + 1e-4
    th = np.arctan2(v, u)
    n = noise(h, w, rng, 10, 5)
    wave = np.cos(arms * (th - twist * np.log(rad + 0.12)) + (n - 0.5) * 2.4) * 0.5 + 0.5
    disc = np.exp(-(rad * 1.75) ** 2)
    arm = wave ** 2.2 * disc * smooth(rad, 0.03, 0.28) * (0.45 + 0.9 * n)
    core = np.exp(-(rad * 6.2) ** 2) + 0.42 * np.exp(-(rad * 2.9) ** 2)
    return arm, core, disc * wave


def clouds(h, w, rng, base, octaves, gain):
    """Cloud noise bent by more noise, so no straight edges of the noise grid are left."""
    m = max(h, w)
    H, W = int(h * 1.5), int(w * 1.5)
    n = noise(H, W, rng, base + 2, octaves, gain)
    dx, dy = noise(h, w, rng, base + 3, 4) - 0.5, noise(h, w, rng, base + 3, 4) - 0.5
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    u = np.clip(x + W / 6 + dx * m * 0.14, 0, W - 1).astype(int)
    v = np.clip(y + H / 6 + dy * m * 0.14, 0, H - 1).astype(int)
    out = n[v, u]
    out = np.asarray(Image.fromarray(out, 'F').resize((max(1, w // 2), max(1, h // 2)), Image.BILINEAR).resize((w, h), Image.BICUBIC))
    return (out - out.min()) / (out.max() - out.min())


def nebula(h, w, rng, stops, base=2, contrast=(0.35, 0.8)):
    n = clouds(h, w, rng, base, 7, 0.56)
    return smooth(n, *contrast), clouds(h, w, rng, base + 1, 6, 0.55)


# ---------------------------------------------------------------- scenes
def milky_way(h, w, rng, x0, x1):
    """A diagonal band of dust and stars, rising to the right: glow, dark lanes, core."""
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    ax, ay, bx, by = x0 * w, h * 1.12, x1 * w, -h * 0.12
    L = np.hypot(bx - ax, by - ay)
    ux, uy = (bx - ax) / L, (by - ay) / L
    t = ((x - ax) * ux + (y - ay) * uy) / L
    d = (-(x - ax) * uy + (y - ay) * ux) / h
    n, m = clouds(h, w, rng, 4, 7, 0.6), clouds(h, w, rng, 6, 7, 0.62)
    d = d + (n - 0.5) * 0.24
    ends = smooth(t, -0.1, 0.25) * (1 - smooth(t, 0.8, 1.1))
    band = np.exp(-(d / 0.15) ** 2) * ends * (0.35 + 0.9 * n)
    lane = np.exp(-((d + 0.02) / 0.055) ** 2) * smooth(m, 0.42, 0.7) * ends
    core = np.exp(-(d / 0.07) ** 2 - ((t - 0.5) / 0.10) ** 2) + 0.45 * np.exp(-(d / 0.10) ** 2 - ((t - 0.5) / 0.24) ** 2)
    wide = np.exp(-(d / 0.34) ** 2) * ends
    return band, lane, core, wide


def hero_night():
    rng = np.random.default_rng(21)
    h, w = 560, 2400
    x = np.linspace(0, 1, w, dtype=np.float32)[None, :].repeat(h, 0)
    img = mix(hx('#0e1529')[None, None].repeat(h, 0).repeat(w, 1), hx('#192342'), smooth(x, 0, 0.55))
    img = mix(img, hx('#24294a'), smooth(x, 0.5, 1))
    band, lane, core, wide = milky_way(h, w, rng, 0.48, 0.95)
    a, b = nebula(h, w, rng, None)
    right = smooth(x, 0.34, 0.8)  # text sits on the calm left side
    img = screen(img, hx('#46508f'), a * right * 0.34)
    img = screen(img, hx('#5a4a94'), wide * 0.42)
    img = screen(img, hx('#8b7cc4'), np.clip(band * 0.62, 0, 0.8))
    img = screen(img, hx('#7fa6dc'), np.clip(band * smooth(b, 0.4, 0.8) * 0.6, 0, 0.7))
    img = screen(img, hx('#ffdfb0'), np.clip(core * 0.85, 0, 1))
    img = mix(img, hx('#131a38'), np.clip(lane * 0.62, 0, 0.7))
    img = stars(img, rng, 16000, 1.0, region=0.03 + np.clip(band, 0, 1) * 1.2, glow=0)
    img = stars(img, rng, 1300, 0.85, region=0.3 + 0.7 * right, glow=14)
    save(img + rng.normal(0, 0.006, (h, w, 1)), 'hero-night.webp', 95)  # grain, so the dark gradient has no steps


def hero_day():
    rng = np.random.default_rng(8)
    h, w = 560, 2400
    x = np.linspace(0, 1, w, dtype=np.float32)[None, :].repeat(h, 0)
    y = np.linspace(0, 1, h, dtype=np.float32)[:, None].repeat(w, 1)
    img = mix(hx('#e5e9fa')[None, None].repeat(h, 0).repeat(w, 1), hx('#ece4f2'), smooth(x, 0.0, 0.5))
    img = mix(img, hx('#dbe3f8'), np.exp(-((x - 0.6) / 0.16) ** 2) * (1 - y) * 0.8)
    img = mix(img, hx('#f4ebd9'), smooth(x + 0.22 * y, 0.72, 1.12))
    band, lane, core, wide = milky_way(h, w, rng, 0.48, 0.95)
    a, b = nebula(h, w, rng, None, 2, (0.38, 0.85))
    right = smooth(x, 0.3, 0.8)
    img = mix(img, hx('#fbf9ff'), a * (0.15 + 0.35 * right))
    img = mix(img, hx('#c9c4ea'), np.clip(wide * 0.38, 0, 1))
    img = mix(img, hx('#a9b0de'), np.clip(band * 0.85, 0, 0.85))
    img = mix(img, hx('#d3a9cb'), np.clip(band * smooth(b, 0.4, 0.8) * 0.8, 0, 0.8))
    img = mix(img, hx('#8f8fbf'), np.clip(lane * 0.55, 0, 0.6))
    img = mix(img, hx('#fff3da'), np.clip(core * 0.85, 0, 1))
    img = stars(img, rng, 9000, 1.0, region=0.02 + np.clip(band, 0, 1) * 1.2, glow=0)
    img = stars(img, rng, 380, 0.95, region=0.15 + right, glow=16)
    save(img, 'hero-day.webp', 95)


def backdrop():
    """Page background: almost nothing, so cards and text stay in charge."""
    rng = np.random.default_rng(3)
    h, w = 1000, 1600
    a, b = nebula(h, w, rng, None, 2)
    img = hx('#0b1020')[None, None].repeat(h, 0).repeat(w, 1)
    img = screen(img, hx('#2b3f78'), a * 0.34)
    img = screen(img, hx('#5a4f92'), smooth(b, 0.55, 0.95) * 0.20)
    save(stars(img, rng, 420, 0.42, glow=0), 'backdrop-night.webp', 82)
    img = hx('#f3f5fc')[None, None].repeat(h, 0).repeat(w, 1)
    img = mix(img, hx('#e4e4f6'), a * 0.75)
    img = mix(img, hx('#dfe9f7'), smooth(b, 0.5, 0.95) * 0.7)
    save(img, 'backdrop-day.webp', 82)


# ---------------------------------------------------------------- planets
def sphere(size, seed, stops, light=(-0.55, -0.5, 0.67), bands=0.0, craters=0, rim=None, dark=0.10, tilt=0.35, soft=0.12, phase=None):
    """A lit ball. `stops`: colours from low to high ground. Returns rgb, alpha."""
    rng = np.random.default_rng(seed)
    n = size * 2
    y, x = np.mgrid[0:n, 0:n].astype(np.float32)
    x, y = (x + 0.5) / n * 2 - 1, (y + 0.5) / n * 2 - 1
    R = 0.96
    r2 = (x * x + y * y) / R ** 2
    z = np.sqrt(np.clip(1 - r2, 0, 1))
    ca, sa = np.cos(tilt), np.sin(tilt)
    px, py = (x * ca + y * sa) / R, (-x * sa + y * ca) / R
    lon, lat = np.arctan2(px, z + 1e-6), np.arcsin(np.clip(py, -1, 1))
    th, tw = 512, 1024
    tex = noise(th, tw, rng, 5, 7, 0.58, True)
    if bands:
        yy = np.linspace(0, 1, th, dtype=np.float32)[:, None].repeat(tw, 1)
        b1 = noise(th, 8, rng, 7, 5)[:, :1].repeat(tw, 1)
        wob = (tex - 0.5) * 0.09
        idx = np.clip(((yy + wob) * th).astype(int), 0, th - 1)
        tex = tex * (1 - bands) + b1[idx, np.arange(tw)[None, :]] * bands
    if craters:
        im = Image.fromarray((tex * 255).astype(np.uint8)).convert('L')
        shade = np.zeros((th, tw), np.float32)
        ty, tx = np.mgrid[0:th, 0:tw].astype(np.float32)
        for _ in range(craters):
            cy, cx, cr = rng.uniform(60, th - 60), rng.uniform(0, tw), rng.uniform(4, 26) * rng.random() ** 0.8 + 4
            d = np.sqrt((ty - cy) ** 2 + (np.minimum(abs(tx - cx), tw - abs(tx - cx)) * np.cos((cy / th - 0.5) * np.pi)) ** 2) / cr
            shade += np.where(d < 1, -0.16 * (1 - d ** 4), 0) + 0.13 * np.exp(-((d - 1.05) / 0.14) ** 2)
        tex = np.clip(np.asarray(im, np.float32) / 255 + shade, 0, 1)
    u = ((lon / (2 * np.pi) + 0.5) * (tw - 1)).astype(int)
    v = ((lat / np.pi + 0.5) * (th - 1)).astype(int)
    t = tex[v, u]
    cols = [hx(c) for c in stops]
    k = np.clip(t, 0, 0.9999) * (len(cols) - 1)
    i = k.astype(int)
    arr = np.stack(cols)
    col = arr[i] + (arr[np.minimum(i + 1, len(cols) - 1)] - arr[i]) * (k - i)[..., None]
    L = np.array(light, np.float32)
    L /= np.linalg.norm(L)
    lam = (x / R) * L[0] + (y / R) * L[1] + z * L[2]
    lit = smooth(lam, -soft, 0.85)
    if phase is not None:  # moon phase: 0 new, 0.5 full, 1 new again
        side = np.cos(2 * np.pi * phase)
        edge = np.sqrt(np.clip(1 - (y / R) ** 2, 0, 1)) * side
        s = (x / R) if phase <= 0.5 else -(x / R)
        lit = smooth(s - edge, -0.05, 0.10) * (0.55 + 0.45 * z)
        if phase == 0.5:
            lit = 0.55 + 0.45 * z
    shade = hx('#3c4a86') if dark < 0.4 else hx('#a9add6')  # shadows are blue or lavender, never black
    img = mix(col * shade * (0.45 if dark < 0.4 else 1.0), col, dark + (1 - dark) * lit)
    if rim:
        img = screen(img, hx(rim), (1 - z) ** 3.2 * (0.25 + 0.75 * lit) * 0.85)
    alpha = smooth(1 - np.sqrt(r2), 0.0, 0.012)
    small = lambda a: np.asarray(Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8)).resize((size, size), Image.LANCZOS), np.float32) / 255
    return small(img), small(alpha)


def ringed(size, seed, stops, ring_cols, name, light=(-0.55, -0.5, 0.67), dark=0.1, rim=None, tilt=-0.38, squash=0.27):
    """A planet with rings that pass behind and in front of it."""
    rng = np.random.default_rng(seed + 100)
    ball = int(size * 0.52)
    rgb, al = sphere(ball, seed, stops, light=light, bands=0.72, rim=rim, dark=dark, tilt=tilt)
    W, H = size, int(size * 0.78)
    y, x = np.mgrid[0:H * 2, 0:W * 2].astype(np.float32) / 2
    dx, dy = x - W / 2, y - H / 2
    ca, sa = np.cos(tilt), np.sin(tilt)
    u, v = dx * ca + dy * sa, (-dx * sa + dy * ca) / squash
    rad = np.sqrt(u * u + v * v) / (ball / 2)
    prof = np.interp(rad, np.linspace(1.2, 1.95, 160), np.convolve(rng.random(160), np.ones(7) / 7, 'same'))
    a = smooth(rad, 1.24, 1.30) * (1 - smooth(rad, 1.84, 1.92)) * (0.35 + 0.65 * prof)
    a *= 1 - 0.75 * np.exp(-((rad - 1.62) / 0.022) ** 2)
    c0, c1 = hx(ring_cols[0]), hx(ring_cols[1])
    ring = mix(c0[None, None].repeat(H * 2, 0).repeat(W * 2, 1), c1, smooth(rad, 1.25, 1.9))
    # the planet's shadow on the far side of the ring, fading outwards
    side = smooth(u / (ball / 2), 0.55, 0.95) * (1 - smooth(rad, 1.35, 1.75)) * (v < 0)
    ring = mix(ring, ring * hx('#3c4a86') * 0.8, side * 0.8)
    front = v > 0
    canvas = np.zeros((H * 2, W * 2, 4), np.float32)

    def over(rgb_, a_):
        A = a_[..., None]
        canvas[..., :3] = rgb_ * A + canvas[..., :3] * (1 - A)
        canvas[..., 3:] = A + canvas[..., 3:] * (1 - A)
    over(ring, a * ~front)
    big = lambda arr: np.asarray(Image.fromarray((arr * 255).astype(np.uint8)).resize((ball * 2, ball * 2), Image.LANCZOS), np.float32) / 255
    pr, pa = np.zeros((H * 2, W * 2, 3), np.float32), np.zeros((H * 2, W * 2), np.float32)
    ox, oy = W - ball, H - ball
    pr[oy:oy + ball * 2, ox:ox + ball * 2], pa[oy:oy + ball * 2, ox:ox + ball * 2] = big(rgb), big(al)
    over(pr, pa)
    over(ring, a * front)
    al2 = canvas[..., 3]
    col = canvas[..., :3] / np.maximum(al2, 1e-3)[..., None]
    out = np.dstack([np.clip(col, 0, 1), al2])
    im = Image.fromarray((out * 255).astype(np.uint8)).resize((W, H), Image.LANCZOS)
    if name:
        im.save(os.path.join(OUT, name), quality=90, method=5)
    return im


NIGHT_PLANET = ['#22376b', '#3f5f9e', '#6f8fc8', '#a6b6e2', '#dcd9ee']
DAY_PLANET = ['#a7b7dd', '#c3cdea', '#dedcf1', '#f3ecf0', '#fffaf0']


def bodies():
    ringed(620, 4, NIGHT_PLANET, ('#d9cfae', '#7f95cf'), 'planet-night.webp', rim='#a9c2ff')
    ringed(620, 9, DAY_PLANET, ('#e2d2a4', '#b9c1e4'), 'planet-day.webp', dark=0.62, rim='#ffffff')
    for name, stops, dark, rim in (('moon-night.webp', ['#6d7694', '#a4acc6', '#ccd2e4', '#eceef7'], 0.05, '#cfdcff'),
                                   ('moon-day.webp', ['#c5cbe2', '#d9ddee', '#ebecf6', '#fbfaf6'], 0.66, '#ffffff')):
        rgb, a = sphere(420, 12, stops, craters=70, rim=rim, dark=dark, light=(-0.7, -0.35, 0.55))
        save(rgb, name, 90, a)
    for name, seed, stops, dark in (('orb-night.webp', 31, ['#3a2f66', '#6f62a8', '#a69bd8', '#d8c9ec'], 0.08),
                                    ('orb-day.webp', 32, ['#9cc3c8', '#b4d3d5', '#d5e6ea', '#f4f7f4'], 0.62)):
        rgb, a = sphere(240, seed, stops, bands=0.5, rim='#e9e4ff', dark=dark)
        save(rgb, name, 88, a)
    # the golden family of the greeting banner
    ringed(420, 16, ['#8a6238', '#c1945c', '#e3c08a', '#f7e6c2'], ('#f0d8a4', '#a98a5c'), 'saturn-night.webp', rim='#ffe9c0', tilt=-0.3)
    ringed(420, 16, ['#d9b98e', '#e8cfa8', '#f3e2c6', '#fdf6e8'], ('#d8bd86', '#c9b3a0'), 'saturn-day.webp', dark=0.62, rim='#ffffff', tilt=-0.3)
    for name, stops, dark, rim in (('jupiter-night.webp', ['#7d5036', '#b98459', '#dcb88c', '#f4e3cb'], 0.06, '#ffe2b8'),
                                   ('jupiter-day.webp', ['#c99f80', '#e0bf9d', '#efdcc4', '#fbf4e8'], 0.6, '#ffffff')):
        rgb, a = sphere(260, 45, stops, bands=0.86, rim=rim, dark=dark, tilt=0.2)
        save(rgb, name, 90, a)
    for name, stops, rim in (('crescent-night.webp', ['#c9a76a', '#ecd29c', '#fbeac2', '#fff8e4'], '#fff2cf'), ('crescent-day.webp', ['#d9bb84', '#ecd6a8', '#f8ebcb', '#fffaf0'], '#ffffff')):
        rgb, a = sphere(300, 12, stops, craters=46, rim=None, dark=1.0, light=(0.7, 0.2, 0.6))
        n = 300
        yy, xx = np.mgrid[0:n, 0:n].astype(np.float32) / n * 2 - 1
        cut = smooth(np.hypot(xx + 0.42, yy + 0.12), 0.80, 0.86)  # a true crescent: the dark side is see-through
        save(rgb, name, 90, a * cut)
    # eight moon phases in one strip, for the month and streak marks
    strip = Image.new('RGBA', (96 * 8, 96))
    for i in range(8):
        rgb, a = sphere(96, 12, ['#8f98b8', '#b9c0d8', '#d8dfef', '#f3f4fb'], craters=36, dark=0.16, phase=i / 8)
        strip.paste(Image.fromarray((np.dstack([rgb, a]) * 255).astype(np.uint8)), (96 * i, 0))
    strip.save(os.path.join(OUT, 'moon-phases.webp'), quality=88, method=5)


def galaxy_tiles():
    """Square-ish galaxy pictures for countdown covers."""
    for name, night in (('galaxy-night.webp', True), ('galaxy-day.webp', False)):
        rng = np.random.default_rng(77)
        h, w = 520, 900
        a, b = nebula(h, w, rng, None)
        arm, core, disc = galaxy(h, w, 560, 250, 400, 0.52, -0.5, rng)
        if night:
            img = hx('#111c3b')[None, None].repeat(h, 0).repeat(w, 1)
            img = screen(img, hx('#4a5ea6'), a * 0.55)
            img = screen(img, hx('#94a9ea'), np.clip(arm, 0, .9))
            img = screen(img, hx('#c9aee6'), np.clip(arm ** 1.5, 0, .8))
            img = screen(img, hx('#ffe8bf'), np.clip(core, 0, 1))
            img = stars(img, rng, 2600, 0.85, region=0.12 + disc * 1.4, glow=6)
        else:
            img = mix(hx('#e6ebf8')[None, None].repeat(h, 0).repeat(w, 1), hx('#d5cfec'), a * 0.8)
            img = mix(img, hx('#a9b5e0'), np.clip(arm * 1.3, 0, .8))
            img = mix(img, hx('#fffaf0'), np.clip(core * 1.1, 0, 1))
            img = stars(img, rng, 260, 0.95, region=0.3 + disc, glow=9)
        save(img, name, 86)


# ---------------------------------------------------------------- app icon
def icon():
    S = 1024
    rng = np.random.default_rng(2)
    y, x = np.mgrid[0:S, 0:S].astype(np.float32) / S
    img = mix(hx('#111b3c')[None, None].repeat(S, 0).repeat(S, 1), hx('#33508f'), smooth(x * 0.45 + y * 0.75, 0.15, 1.15))
    a, b = nebula(S, S, rng, None)
    img = screen(img, hx('#7b6dc0'), a * smooth(1 - y, 0.1, 1) * 0.6)
    img = stars(img, rng, 90, 0.9, glow=5)
    base = Image.fromarray((np.clip(img, 0, 1) * 255).astype(np.uint8)).convert('RGBA')
    planet = ringed(1000, 4, ['#4d6bb0', '#86a0d6', '#b7c3ec', '#dcd8f2', '#ffffff'], ('#f1dda6', '#e6cf95'), None, rim='#dfe8ff', dark=0.2, squash=0.25)
    # a strong ring so the shape still reads at 16 px
    base.alpha_composite(planet, ((S - planet.width) // 2, (S - planet.height) // 2 + 18))
    d = Image.new('RGBA', (S, S))
    dr = ImageDraw.Draw(d)
    cx, cy, r = 770, 236, 92
    pts = []
    for i in range(8):
        rr = r if i % 2 == 0 else r * 0.24
        t = np.pi / 4 * i - np.pi / 2
        pts.append((cx + rr * np.cos(t), cy + rr * np.sin(t)))
    dr.polygon(pts, fill=(250, 226, 164, 255))
    glow = d.filter(ImageFilter.GaussianBlur(26))
    base.alpha_composite(glow)
    base.alpha_composite(d)
    full = base.copy()
    mask = Image.new('L', (S * 2, S * 2), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, S * 2 - 1, S * 2 - 1], radius=460, fill=255)
    base.putalpha(mask.resize((S, S), Image.LANCZOS))
    p = lambda *q: os.path.join(ROOT, *q)
    base.resize((512, 512), Image.LANCZOS).save(p('build/icon.png'))
    base.resize((512, 512), Image.LANCZOS).save(p('resources/icon.png'))
    base.resize((32, 32), Image.LANCZOS).save(p('resources/tray.png'))
    sizes = [(s, s) for s in (16, 24, 32, 48, 64, 128, 256)]
    base.resize((256, 256), Image.LANCZOS).save(p('build/icon.ico'), sizes=sizes)
    base.resize((64, 64), Image.LANCZOS).save(p('resources/tray.ico'), sizes=[(16, 16), (20, 20), (24, 24), (32, 32), (48, 48)])
    ic = p('src/renderer/pwa-public/icons')
    for n, s in (('icon-192.png', 192), ('icon-512.png', 512), ('favicon-32.png', 32)):
        base.resize((s, s), Image.LANCZOS).save(os.path.join(ic, n))
    full.convert('RGB').resize((180, 180), Image.LANCZOS).save(os.path.join(ic, 'apple-touch-icon.png'))
    full.convert('RGB').resize((512, 512), Image.LANCZOS).save(os.path.join(ic, 'maskable-512.png'))
    base.resize((160, 160), Image.LANCZOS).save(os.path.join(OUT, 'logo.webp'), quality=92)
    # installer pictures (24-bit BMP, sizes fixed by NSIS)
    side = Image.open(os.path.join(OUT, 'sidebar-night.webp')).convert('RGB').crop((0, 0, 520, 995)).resize((164, 314), Image.LANCZOS)
    side.paste(base.resize((96, 96), Image.LANCZOS), (34, 90), base.resize((96, 96), Image.LANCZOS))
    side.save(p('installer/welcome.bmp'))
    head = Image.new('RGB', (150, 57), (244, 245, 252))
    head.paste(base.resize((46, 46), Image.LANCZOS), (98, 5), base.resize((46, 46), Image.LANCZOS))
    head.save(p('installer/header.bmp'))


if __name__ == '__main__':
    hero_night(); hero_day()
    backdrop(); bodies(); galaxy_tiles(); icon()
