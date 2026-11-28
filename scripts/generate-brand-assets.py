"""Render the GlanceWire mark into every browser, PWA, social and G2 icon surface."""
from __future__ import annotations

from pathlib import Path

import cairosvg
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
PUBLIC.mkdir(exist_ok=True)

MARK = PUBLIC / "logo-mark.svg"
INK = "#F1F5F1"
SIGNAL = "#83E5B4"
MINT = "#B1FFD4"
MOSS = "#527D68"
GROUND = "#07110E"
SEGOE_BOLD = "C:/Windows/Fonts/segoeuib.ttf"
SEGOE = "C:/Windows/Fonts/segoeui.ttf"
MONO = "C:/Windows/Fonts/consola.ttf"
MONO_BOLD = "C:/Windows/Fonts/consolab.ttf"


def mark(size: int) -> Image.Image:
    return Image.open(
        __import__("io").BytesIO(
            cairosvg.svg2png(url=str(MARK), output_width=size, output_height=size)
        )
    ).convert("RGBA")


def tracked(draw: ImageDraw.ImageDraw, xy, text, font, fill, tracking):
    x, y = xy
    for ch in text:
        draw.text((x, y), ch, font=font, fill=fill)
        x += draw.textlength(ch, font=font) + tracking


def rounded_icon(size: int, inset_ratio: float = 0.0, background: str = GROUND) -> Image.Image:
    canvas = Image.new("RGBA", (size, size), background)
    inner = int(round(size * (1 - inset_ratio * 2)))
    logo = mark(inner)
    offset = (size - inner) // 2
    canvas.alpha_composite(logo, (offset, offset))
    return canvas


# Browser / PWA icons
icon512 = rounded_icon(512)
icon512.save(PUBLIC / "icon-512.png")
icon512.resize((192, 192), Image.LANCZOS).save(PUBLIC / "icon-192.png")
icon512.resize((180, 180), Image.LANCZOS).save(PUBLIC / "apple-icon.png")
maskable = rounded_icon(512, inset_ratio=0.14)
maskable.save(PUBLIC / "icon-maskable-512.png")
rounded_icon(512).save(PUBLIC / "icon.png")

# Favicon: multi-resolution ICO
ico_sizes = [16, 24, 32, 48, 64]
frames = [mark(s) for s in ico_sizes]
frames[-1].save(ROOT / "src" / "app" / "favicon.ico", format="ICO", sizes=[(s, s) for s in ico_sizes])
frames[-1].save(PUBLIC / "favicon.ico", format="ICO", sizes=[(s, s) for s in ico_sizes])

# Even Hub / G2 icon: 24x24 greyscale, white-on-black for the firmware shelf.
g2 = Image.new("RGBA", (96, 96), (0, 0, 0, 255))
g2_mark = mark(96)
g2.alpha_composite(g2_mark, (0, 0))
g2_gray = g2.convert("L").convert("RGBA")
g2_dir = ROOT / "apps" / "g2-app" / "public"
g2_dir.mkdir(parents=True, exist_ok=True)
g2_gray.resize((24, 24), Image.LANCZOS).save(g2_dir / "icon.png")

# Social card 1200x630
W, H = 1200, 630
og = Image.new("RGB", (W, H), GROUND)
glow = Image.new("RGB", (W, H), GROUND)
gd = ImageDraw.Draw(glow)
gd.ellipse((-180, -220, 760, 620), fill=(20, 54, 40))
gd.ellipse((690, 310, 1390, 980), fill=(16, 42, 32))
glow = glow.filter(ImageFilter.GaussianBlur(110))
og = Image.blend(og, glow, 0.72)
od = ImageDraw.Draw(og, "RGBA")
for x in range(0, W, 56):
    od.line((x, 0, x, H), fill=(131, 229, 180, 12), width=1)
for y in range(0, H, 56):
    od.line((0, y, W, y), fill=(131, 229, 180, 12), width=1)

og = og.convert("RGBA")
og.alpha_composite(mark(178), (86, 96))
od = ImageDraw.Draw(og, "RGBA")
tracked(od, (304, 150), "GLANCEWIRE", ImageFont.truetype(SEGOE_BOLD, 76), INK, 5)
tracked(od, (309, 244), "SIGNAL ATLAS · AI AZIMARA", ImageFont.truetype(MONO, 19), SIGNAL, 4)
od.line((86, 330, 1114, 330), fill=(131, 229, 180, 58), width=1)
tracked(od, (86, 386), "YOUR DIGITAL WORLD.", ImageFont.truetype(SEGOE_BOLD, 42), INK, 1)
tracked(od, (86, 444), "ONLY WHAT MATTERS.", ImageFont.truetype(SEGOE_BOLD, 42), MINT, 1)

pill_text = "EVEN REALITIES G2  ·  HEADS UP 2026"
pill_font = ImageFont.truetype(MONO, 18)
pill_w = int(od.textlength(pill_text, font=pill_font))
od.rounded_rectangle((86, 548, 86 + pill_w + 44, 596), radius=24, outline=(131, 229, 180, 120), width=1)
od.text((108, 559), pill_text, font=pill_font, fill=SIGNAL)
tracked(od, (862, 565), "GLANCE · THINK · ACT", ImageFont.truetype(MONO, 18), INK, 2)
og.convert("RGB").save(PUBLIC / "og-image.png", optimize=True)

# Repo / demo source copy
DEMO_LOGO = ROOT / "demo" / "glancewire-film" / "assets" / "logo-signal.svg"
DEMO_LOGO.write_text(MARK.read_text(), encoding="utf-8")

print("generated", sorted(p.name for p in PUBLIC.glob("*.png")) + ["favicon.ico", "g2 icon", "demo logo"])
